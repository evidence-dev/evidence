import { containsVariableSyntax, type Validator } from './types';

const QUERY_ONLY_ATTRIBUTES = [
	'column',
	'dark_column',
	'description_column',
	'filters',
	'where',
	'order',
	'limit',
	'qualify',
	'refresh_interval'
] as const;

const BLOCKED_CAPTURE_PATH_PREFIXES = [
	'/api/pdf-download',
	'/api/agent-screenshot',
	'/api/mcp-render-chart',
	'/api/slack/render-chart'
] as const;

function normalizeCapturePathname(pathname: string): string | null {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return null;
	}
	const resolved: string[] = [];
	for (const segment of decoded.split('/')) {
		if (!segment || segment === '.') continue;
		if (segment === '..') {
			resolved.pop();
		} else {
			resolved.push(segment);
		}
	}
	return `/${resolved.join('/')}`;
}

function isBlockedCaptureImageSource(raw: unknown): boolean {
	if (typeof raw !== 'string') return false;
	const trimmed = raw.trim();
	if (!trimmed.startsWith('/') || trimmed.startsWith('//') || containsVariableSyntax(trimmed)) {
		return false;
	}
	try {
		const { pathname } = new URL(trimmed, 'http://localhost');
		const normalized = normalizeCapturePathname(pathname);
		if (normalized === null) return false;
		if (
			BLOCKED_CAPTURE_PATH_PREFIXES.some(
				(prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
			)
		) {
			return true;
		}
		return normalized.endsWith('/-/thumbnail') || normalized.includes('/-/thumbnail/');
	} catch {
		return false;
	}
}

/**
 * The image tag has two mutually exclusive sources: a static `url` or a
 * `data` + `column` query. Enforces exactly one source and that alt text is
 * available (`description` or `description_column`). Presence-only checks, so
 * it needs no metadata and never false-positives on variable values.
 */
export const validateImageSource = (): Validator => (node) => {
	const has = (attr: string): boolean => node.attributes[attr] !== undefined;

	const errors: ReturnType<Validator> = [];
	const error = (message: string) =>
		errors.push({
			id: 'invalid-image-source',
			level: 'error' as const,
			message,
			location: node.location
		});

	// Truthy, not presence: matches the model's isDataDriven so `data=""` gets
	// static-mode messages (validateEmptyAttributes flags the empty string itself).
	if (node.attributes['data']) {
		if (has('url')) error('url: Cannot be combined with data — use column to load the URL');
		if (has('dark_url')) error('dark_url: Cannot be combined with data — use dark_column instead');
		if (!has('column')) error('column: Required when data is provided');
		if (!has('description') && !has('description_column'))
			error('description: Provide description or description_column for the image alt text');
	} else {
		if (!has('url')) error('url: Required unless data is provided');
		if (!has('description')) error('description: Required');
		for (const attr of QUERY_ONLY_ATTRIBUTES) {
			if (has(attr)) error(`${attr}: Requires data`);
		}
		for (const attr of ['url', 'dark_url'] as const) {
			if (isBlockedCaptureImageSource(node.attributes[attr])) {
				error(`${attr}: Cannot reference a capture or PDF export endpoint`);
			}
		}
	}

	return errors;
};
