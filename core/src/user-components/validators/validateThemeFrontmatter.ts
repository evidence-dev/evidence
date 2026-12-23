import type { ValidateError } from '@markdoc/markdoc';
import yaml from 'js-yaml';
import { z } from 'zod';
import { hexColorSchema, themeOverridesSchema } from '../../types/theme';
import type { ValidationContext } from './types';

type Path = (string | number)[];
type ThemeIssue = { id: string; level: 'error' | 'warning'; path: Path; message: string };

// An object that prints as "null", so a `null:` key is still reported by name.
const INHERIT = Object('null') as object;

// js-yaml builds this type only for a written-out `null` or `~`; a blank value stays null.
const yamlSchema = yaml.DEFAULT_SCHEMA.extend({
	implicit: [
		new yaml.Type('tag:yaml.org,2002:null', {
			kind: 'scalar',
			resolve: (data) => /^(~|null)$/i.test(data ?? ''),
			construct: () => INHERIT
		})
	]
});

// The theme schema drops bad values and unknown keys silently, so it can't report them itself.
export function validateThemeFrontmatter(
	rawFrontmatter: string | undefined,
	context?: ValidationContext
): ValidateError[] {
	if (!context?.useRelativeResolution || !rawFrontmatter) return [];
	const theme = (loadYaml(rawFrontmatter) as Record<string, unknown> | null | undefined)?.theme;
	const lines = rawFrontmatter.split(/\r?\n/);
	return locateIssues(theme, ['theme'], lines).map(({ id, level, message, index }) => {
		// The opening `---` is editor line 0, so frontmatter line i is editor line i + 1.
		const editorLine = index + 1;
		return {
			type: 'text',
			lines: [editorLine, editorLine],
			location: {
				start: { line: editorLine, character: 0 },
				end: { line: editorLine, character: lines[index].length }
			},
			error: { id, level, message }
		};
	});
}

export type ThemeFileIssue = {
	level: 'error' | 'warning';
	message: string;
	/** Dotted path, e.g. `colors.base.light`. */
	path: string;
	/** 1-based line. */
	line: number;
};

/**
 * The page `theme:` checks, for a whole `theme.yaml`. Only what the theme schema rejects is an
 * error, because errors block publishing; values it drops are warnings.
 */
export function validateThemeFile(content: string): ThemeFileIssue[] {
	let parsed: unknown;
	try {
		parsed = yaml.load(content);
	} catch (err) {
		const { reason, message, mark } = err as yaml.YAMLException;
		return [{ level: 'error', message: reason ?? message, path: '', line: (mark?.line ?? 0) + 1 }];
	}
	// An empty file inherits everything.
	if (parsed === null || parsed === undefined) return [];

	const rejected = new Set(
		themeOverridesSchema.safeParse(parsed).error?.issues.map((issue) => issue.path.join('.'))
	);
	return locateIssues(loadYaml(content), [], content.split(/\r?\n/)).map(
		({ message, path, index }) => ({
			level: rejected.has(path.join('.')) ? 'error' : 'warning',
			message,
			path: path.join('.'),
			line: index + 1
		})
	);
}

function loadYaml(source: string): unknown {
	try {
		return yaml.load(source, { schema: yamlSchema });
	} catch {
		return undefined;
	}
}

/** Problems in `theme`, each with the index of the source line it sits on. */
function locateIssues(
	theme: unknown,
	root: Path,
	lines: string[]
): (ThemeIssue & { index: number })[] {
	if (theme === undefined || theme === INHERIT) return [];
	const issues: ThemeIssue[] = [];
	collectIssues(themeOverridesSchema, theme, root, issues);
	if (issues.length === 0) return [];
	const lineByPath = indexLines(lines);
	return issues.map((issue) => ({ ...issue, index: findLine(lineByPath, issue.path) }));
}

const pathLabel = (path: Path) => path.join('.') || 'theme.yaml';

function collectIssues(schema: z.ZodType, value: unknown, path: Path, issues: ThemeIssue[]) {
	const inner = unwrap(schema);
	const invalid = (message: string): void => {
		issues.push({ id: 'frontmatter-invalid-theme-value', level: 'error', path, message });
	};

	// A written-out null means "inherit from the project theme" wherever the schema allows it.
	if (value === INHERIT && schema.safeParse(null).success) return;
	if (value === INHERIT || value === null) {
		if (inner === hexColorSchema) return invalid(errorMessage(inner, null));
		const fix =
			inner instanceof z.ZodObject ? `Set one of: ${keyList(inner)}` : 'Set a value or remove it';
		return invalid(`${pathLabel(path)} is empty. ${fix}`);
	}

	if (inner instanceof z.ZodObject) {
		if (Array.isArray(value) && inner.shape.light instanceof z.ZodOptional) {
			// A palette or scale may be a flat list, used for both modes.
			const mode = inner.shape.light;
			if (unwrap(mode) instanceof z.ZodArray) return collectIssues(mode, value, path, issues);
		}
		if (typeof value !== 'object' || Array.isArray(value)) {
			invalid(`${pathLabel(path)} must be a block with keys: ${keyList(inner)}`);
			return;
		}
		for (const [key, child] of Object.entries(value)) {
			if (Object.hasOwn(inner.shape, key)) {
				collectIssues(inner.shape[key], child, [...path, key], issues);
			} else {
				issues.push({
					id: 'frontmatter-unknown-theme-key',
					level: 'warning',
					path: [...path, key],
					message: `Unknown key "${key}" in ${pathLabel(path)}. Valid keys: ${keyList(inner)}`
				});
			}
		}
		return;
	}

	if (inner instanceof z.ZodArray) {
		if (!Array.isArray(value)) {
			invalid(
				`${pathLabel(path)} must be a list of quoted hex colors, e.g. ["#f22e2e", "#1e40af"]`
			);
			return;
		}
		value.forEach((item, i) =>
			collectIssues(inner.element as z.ZodType, item, [...path, i], issues)
		);
		return;
	}

	const message = errorMessage(inner, value);
	if (!message) return;
	if (inner !== hexColorSchema) return invalid(`${pathLabel(path)}: ${message}`);
	invalid(typeof value === 'string' ? `${message} (got "${value}")` : message);
}

function errorMessage(schema: z.ZodType, value: unknown): string {
	return schema.safeParse(value).error?.issues[0].message ?? '';
}

function keyList(schema: z.ZodObject): string {
	return Object.keys(schema.shape).join(', ');
}

function unwrap(schema: z.ZodType): z.ZodType {
	if (
		schema instanceof z.ZodOptional ||
		schema instanceof z.ZodNullable ||
		schema instanceof z.ZodCatch
	) {
		return unwrap(schema.unwrap() as z.ZodType);
	}
	// `z.preprocess()` is pipe(transform, schema); the schema is what we walk.
	if (schema instanceof z.ZodPipe && schema.in instanceof z.ZodTransform) {
		return unwrap(schema.out as z.ZodType);
	}
	return schema;
}

const KEY_RE = /^( *)(?:"([^"]+)"|'([^']+)'|([^\s:#'"-][^:]*?))\s*:(?:\s|$)/;
const LIST_ITEM_RE = /^( *)-(?:\s|$)/;

const pathKey = (path: Path) => JSON.stringify(path);

/** js-yaml reports no positions, so map each block-style key and list item to its line. */
function indexLines(lines: string[]): Map<string, number> {
	const index = new Map<string, number>();
	const parents: { indent: number; path: Path; items: number }[] = [];
	lines.forEach((line, i) => {
		if (/^\s*(#|$)/.test(line)) return;
		const item = LIST_ITEM_RE.exec(line);
		if (item) {
			// A list may sit at the same indent as the key that holds it.
			while (parents.length && parents[parents.length - 1].indent > item[1].length) parents.pop();
			const parent = parents[parents.length - 1];
			if (parent) index.set(pathKey([...parent.path, parent.items++]), i);
			return;
		}
		const match = KEY_RE.exec(line);
		if (!match) return;
		const indent = match[1].length;
		while (parents.length && parents[parents.length - 1].indent >= indent) parents.pop();
		const path = [...(parents[parents.length - 1]?.path ?? []), match[2] ?? match[3] ?? match[4]];
		index.set(pathKey(path), i);
		parents.push({ indent, path, items: 0 });
	});
	return index;
}

/** Inline values (`base: { light: ... }`) have no line of their own; use the nearest parent's. */
function findLine(lineByPath: Map<string, number>, path: Path): number {
	for (let end = path.length; end > 0; end--) {
		const line = lineByPath.get(pathKey(path.slice(0, end)));
		if (line !== undefined) return line;
	}
	return 0;
}
