/**
 * `evidence.crossFilter` for sandboxed author code (html, custom_map). Selecting posts
 * to the parent, which owns the page cross-filter; the highlight test runs locally
 * against the peer selections the parent pushed, so it is synchronous and can sit
 * inside a render loop (`.attr('opacity', d => evidence.crossFilter.isDimmed(d) ? 0.3 : 1)`).
 */
import { clearCoalesced, coalesceAsync, type CoalescedCallback } from './coalesce-async';
import type { SandboxHost } from './runtime-bootstrap';
import {
	hasTuple,
	isInRange,
	normalizeCrossFilterScalar
} from '../../cross-filter/cross-filter-match';
import type {
	CrossFilterScalar,
	CrossFilterSelection
} from '../../cross-filter/cross-filter-values';
import { INACTIVE_CROSS_FILTER_STATE, type SandboxCrossFilterState } from './cross-filter-protocol';

export interface EvidenceCrossFilter {
	readonly active: boolean;
	/** The block's `cross_filter_columns` — the fields `select` picks out of its values. */
	readonly columns: string[];
	/**
	 * Only the selections this block highlights (every selected field is one it shows);
	 * the rest already narrow the rows `evidence.query` returns, so they are not listed.
	 */
	readonly selections: CrossFilterSelection[];
	/** Whether a mark with these values is inside the selection this block highlights. */
	isSelected(values: Record<string, unknown>): boolean;
	/** Whether a mark with these values should fade: a selection this block highlights exists and the mark is outside it. */
	isDimmed(values: Record<string, unknown>): boolean;
	/** Whether anything is selected on the page, including selections that filter this block's queries. */
	readonly anySelection: boolean;
	/**
	 * A plain call replaces the block's selection and re-selecting the same mark clears it;
	 * `{ multi: true }` toggles the mark in and out, as Ctrl/Cmd/Shift-click does on a
	 * built-in chart. Only keys named in `cross_filter_columns` are read, so passing the
	 * whole row is fine.
	 */
	select(values: Record<string, unknown>, options?: { multi?: boolean }): void;
	/** A span on one of the block's columns, as a brush on a chart axis selects. */
	selectRange(
		column: string,
		from: unknown,
		to: unknown,
		options?: { exclusiveEnd?: boolean }
	): void;
	clear(): void;
	/** Fires for the block's own selections and for peers'; returns the unsubscribe. */
	subscribe(cb: (crossFilter: EvidenceCrossFilter) => void): () => void;
}

export interface CrossFilterSdk {
	crossFilter: EvidenceCrossFilter;
	/** Returns whether anything changed, so the runtime can skip a re-render. */
	applyState(next: SandboxCrossFilterState | undefined): boolean;
	reset(): void;
}

// The iframe has no column types: a timestamp-looking string may be a text column (the
// host kept it verbatim) or a date (the host stored its wall clock), so a mark matches
// under either reading. The two readings only differ for strings.
const SCALAR_READINGS: readonly (string | undefined)[] = ['string', undefined];

function scalarsFor(value: unknown): CrossFilterScalar[] {
	const scalars: CrossFilterScalar[] = [];
	for (const jsType of SCALAR_READINGS) {
		const scalar = normalizeCrossFilterScalar(value, jsType);
		if (scalar !== undefined && !scalars.includes(scalar)) scalars.push(scalar);
	}
	return scalars;
}

// Per-column readings are compared against each stored tuple rather than expanded into
// every combination, which would double per ambiguous column (2^n arrays per mark).
function matchesTuples(
	values: Record<string, unknown>,
	columns: readonly { name: string }[],
	tuples: readonly (readonly CrossFilterScalar[])[]
): boolean {
	const readings = columns.map((column) => scalarsFor(values[column.name]));
	if (readings.some((scalars) => scalars.length === 0)) return false;
	if (readings.every((scalars) => scalars.length === 1)) {
		return hasTuple(
			tuples,
			readings.map((scalars) => scalars[0])
		);
	}
	return tuples.some(
		(tuple) =>
			tuple.length === readings.length &&
			tuple.every((scalar, index) => readings[index].includes(scalar))
	);
}

/** Whether `values` fall inside every one of `selections` — the highlight test a peer applies. */
export function isSelectedBy(
	values: Record<string, unknown>,
	selections: readonly CrossFilterSelection[]
): boolean {
	if (selections.length === 0) return false;
	return selections.every((selection) => {
		if ('range' in selection) {
			return scalarsFor(values[selection.columns[0].name]).some((scalar) =>
				isInRange(scalar, selection.range)
			);
		}
		return matchesTuples(values, selection.columns, selection.tuples);
	});
}

function statesDiffer(a: SandboxCrossFilterState, b: SandboxCrossFilterState): boolean {
	if (a.active !== b.active || a.anySelection !== b.anySelection) return true;
	if (a.columns.length !== b.columns.length || a.columns.some((c, i) => c !== b.columns[i]))
		return true;
	return JSON.stringify(a.selections) !== JSON.stringify(b.selections);
}

function assertRecord(values: unknown, method: string): Record<string, unknown> {
	if (typeof values !== 'object' || values === null || Array.isArray(values)) {
		throw new Error(
			`evidence.crossFilter.${method}(values): values must be an object of column → value, e.g. { state: "Maryland" }.`
		);
	}
	return values as Record<string, unknown>;
}

export function createCrossFilterSdk(
	host: SandboxHost,
	initial: SandboxCrossFilterState | undefined
): CrossFilterSdk {
	let state: SandboxCrossFilterState = initial ?? INACTIVE_CROSS_FILTER_STATE;
	const subs = new Set<CoalescedCallback<[EvidenceCrossFilter]>>();

	// Author code may hand a map library's feature properties straight to `select`; keep only what crosses postMessage.
	const pickColumns = (values: Record<string, unknown>): Record<string, unknown> => {
		const picked: Record<string, unknown> = {};
		const wanted = state.columns.length > 0 ? state.columns : Object.keys(values);
		for (const key of wanted) {
			const value = values[key];
			if (value === undefined || typeof value === 'function' || typeof value === 'symbol') continue;
			if (typeof value === 'object' && value !== null && !(value instanceof Date)) continue;
			picked[key] = value;
		}
		return picked;
	};

	const crossFilter: EvidenceCrossFilter = {
		get active() {
			return state.active;
		},
		get columns() {
			return [...state.columns];
		},
		get selections() {
			return structuredClone(state.selections);
		},
		get anySelection() {
			return state.anySelection === true || state.selections.length > 0;
		},
		isSelected(values) {
			return isSelectedBy(assertRecord(values, 'isSelected'), state.selections);
		},
		isDimmed(values) {
			const record = assertRecord(values, 'isDimmed');
			return state.selections.length > 0 && !isSelectedBy(record, state.selections);
		},
		select(values, options) {
			const picked = pickColumns(assertRecord(values, 'select'));
			if (Object.keys(picked).length === 0) {
				const hint =
					state.columns.length > 0
						? `none of ${state.columns.map((c) => `"${c}"`).join(', ')} found in the values`
						: 'set cross_filter_columns=["column"] on the tag to say which fields a selection is on';
				throw new Error(`evidence.crossFilter.select(values): nothing to select — ${hint}.`);
			}
			host.post({ type: 'cross-filter-select', values: picked, multi: options?.multi === true });
		},
		selectRange(column, from, to, options) {
			if (typeof column !== 'string' || !column) {
				throw new Error(
					'evidence.crossFilter.selectRange(column, from, to): column must be a non-empty string.'
				);
			}
			if (from === undefined || from === null || to === undefined || to === null) {
				throw new Error(
					'evidence.crossFilter.selectRange(column, from, to): from and to must both be set.'
				);
			}
			host.post({
				type: 'cross-filter-range',
				column,
				from,
				to,
				exclusiveEnd: options?.exclusiveEnd === true
			});
		},
		clear() {
			host.post({ type: 'cross-filter-clear' });
		},
		subscribe(cb) {
			const serial = coalesceAsync(cb);
			subs.add(serial);
			return () => {
				serial.cancel();
				subs.delete(serial);
			};
		}
	};

	function applyState(next: SandboxCrossFilterState | undefined): boolean {
		const resolved = next ?? INACTIVE_CROSS_FILTER_STATE;
		if (!statesDiffer(state, resolved)) return false;
		state = resolved;
		for (const cb of subs) cb(crossFilter);
		return true;
	}

	return { crossFilter, applyState, reset: () => clearCoalesced(subs) };
}
