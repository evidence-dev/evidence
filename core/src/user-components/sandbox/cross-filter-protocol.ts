/**
 * Cross-filter slice of the sandbox wire protocol, shared by the `{% html %}` and
 * `{% custom_map %}` sandboxes. The parent pushes the block's view of the page
 * cross-filter (`SandboxCrossFilterState`) inside `init` / `state-change`; the
 * sandbox posts the author's `evidence.crossFilter.*` calls back as the
 * fire-and-forget messages below. The parent owns the filter: it resolves
 * columns, normalizes values and writes the URL, exactly as for a built-in chart.
 */
import type { CrossFilterSelection } from '../../cross-filter/cross-filter-values';

/** What a block sees of the page cross-filter. Pure data — structured-cloned into the iframe. */
export interface SandboxCrossFilterState {
	/** Whether cross-filtering is on for this block (attribute or page setting, and a group registered). */
	active: boolean;
	/** The block's `cross_filter_columns` — the fields its own clicks select on. */
	columns: string[];
	/** Selections this block highlights rather than filters by (on fields it shows). */
	selections: CrossFilterSelection[];
	/** Whether anything is selected anywhere on the page, including selections that filter this block. */
	anySelection: boolean;
}

export const INACTIVE_CROSS_FILTER_STATE: SandboxCrossFilterState = Object.freeze({
	active: false,
	columns: [],
	selections: [],
	anySelection: false
}) as SandboxCrossFilterState;

export interface CrossFilterSelectMessage {
	type: 'cross-filter-select';
	values: Record<string, unknown>;
	multi: boolean;
}

export interface CrossFilterRangeMessage {
	type: 'cross-filter-range';
	column: string;
	from: unknown;
	to: unknown;
	exclusiveEnd: boolean;
}

export interface CrossFilterClearMessage {
	type: 'cross-filter-clear';
}

export type CrossFilterSandboxMessage =
	| CrossFilterSelectMessage
	| CrossFilterRangeMessage
	| CrossFilterClearMessage;

export const CROSS_FILTER_MESSAGE_TYPES = [
	'cross-filter-select',
	'cross-filter-range',
	'cross-filter-clear'
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Only JSON-ish scalars and dates make a mark value; anything else came from a bug or a hostile frame.
function isScalarLike(value: unknown): boolean {
	return (
		value === null ||
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean' ||
		typeof value === 'bigint' ||
		value instanceof Date
	);
}

// A value that is not a scalar rejects the whole message rather than being dropped.
export function validateCrossFilterSelectMessage(
	message: unknown
): CrossFilterSelectMessage | null {
	if (!isPlainRecord(message) || message.type !== 'cross-filter-select') return null;
	if (!isPlainRecord(message.values)) return null;
	const values: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(message.values)) {
		if (!isScalarLike(value)) return null;
		values[key] = value;
	}
	if (Object.keys(values).length === 0) return null;
	return { type: 'cross-filter-select', values, multi: message.multi === true };
}

export function validateCrossFilterRangeMessage(message: unknown): CrossFilterRangeMessage | null {
	if (!isPlainRecord(message) || message.type !== 'cross-filter-range') return null;
	if (typeof message.column !== 'string' || message.column.length === 0) return null;
	if (!isScalarLike(message.from) || !isScalarLike(message.to)) return null;
	if (message.from === null || message.to === null) return null;
	return {
		type: 'cross-filter-range',
		column: message.column,
		from: message.from,
		to: message.to,
		exclusiveEnd: message.exclusiveEnd === true
	};
}

export function validateCrossFilterClearMessage(message: unknown): CrossFilterClearMessage | null {
	if (!isPlainRecord(message) || message.type !== 'cross-filter-clear') return null;
	return { type: 'cross-filter-clear' };
}
