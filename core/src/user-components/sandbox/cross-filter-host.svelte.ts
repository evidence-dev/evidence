/**
 * Parent-side cross-filter glue for a sandboxed block (html, custom_map): the state
 * snapshot pushed into the iframe, the per-query predicate `evidence.query` applies,
 * and the handlers for the author's `evidence.crossFilter.*` messages.
 */
import type { CrossFilterBinding } from '../../cross-filter/cross-filter-binding.svelte';
import { isSqlSentinelChar } from '../../interpolate-query-strings';
import type { SqlDialect } from '../../sql-dialect';
import { FILTER_PENDING } from '../common/sql-options';
import {
	validateCrossFilterClearMessage,
	validateCrossFilterRangeMessage,
	validateCrossFilterSelectMessage,
	type SandboxCrossFilterState
} from './cross-filter-protocol';

const PENDING_METADATA_POLL_MS = 50;
const PENDING_METADATA_TIMEOUT_MS = 10_000;

export type SandboxCrossFilterHostOptions = {
	/** Surface an authoring mistake (e.g. selecting a column the tag does not declare) in the diagnostics feed. */
	report?: (message: string) => void;
	/** Whether the named query reads this block's filter (`InlineQueries.filterIdsOf`), so it narrows itself. */
	filtersItself?: (query: string, filterId: string) => boolean;
	sleep?: (ms: number) => Promise<void>;
	/** Clock and timer for the burst budget; injected by tests. */
	now?: () => number;
	schedule?: (callback: () => void, ms: number) => void;
};

const BURST_WINDOW_MS = 100;
const BURST_BUDGET = 32;

type SandboxCrossFilterMessage = { type: string } & Record<string, unknown>;

const SANDBOX_CROSS_FILTER_MESSAGE_TYPES = new Set([
	'cross-filter-select',
	'cross-filter-range',
	'cross-filter-clear'
]);

function isSandboxCrossFilterMessage(message: SandboxCrossFilterMessage): boolean {
	return SANDBOX_CROSS_FILTER_MESSAGE_TYPES.has(message.type);
}

export type SandboxResultColumn = { name: string; clickhouseType?: string; jsType?: string };

function sameType(a: SandboxResultColumn, b: SandboxResultColumn): boolean {
	return a.clickhouseType === b.clickhouseType && a.jsType === b.jsType;
}

function describeType(column: SandboxResultColumn): string {
	return column.clickhouseType ?? column.jsType ?? 'untyped';
}

export class SandboxCrossFilterHost {
	readonly #consumers = new Map<string, CrossFilterBinding>();
	readonly #resultColumnsByQuery = new Map<string, readonly SandboxResultColumn[]>();
	readonly #conflictsReported = new Set<string>();
	#resultColumns = $state<SandboxResultColumn[]>([]);

	constructor(
		private readonly binding: CrossFilterBinding,
		private readonly options: SandboxCrossFilterHostOptions = {}
	) {}

	/**
	 * Columns of the queries the block has run, by name. A block has no `data=`, so these are
	 * the only types that say whether a value it selects is text or a timestamp (an ISO-looking
	 * string in a text column must stay text). Hand them to the binding as `resultColumns`.
	 * When two queries disagree on a name's type, the query that answered first decides and the
	 * block is told, since a selection on that name cannot suit both.
	 */
	get resultColumns(): readonly SandboxResultColumn[] {
		return this.#resultColumns;
	}

	/** The columns `query` returned, as the block last ran it. */
	resultColumnsOf(query: string): readonly SandboxResultColumn[] | undefined {
		return this.#resultColumnsByQuery.get(query);
	}

	noteResultColumns(query: string, columns: readonly SandboxResultColumn[] | undefined): void {
		if (!columns?.length) return;
		const known = this.#resultColumnsByQuery.get(query);
		if (
			known &&
			known.length === columns.length &&
			known.every((c, i) => c.name === columns[i].name && sameType(c, columns[i]))
		)
			return;
		this.#resultColumnsByQuery.set(query, columns);
		this.#resultColumns = this.#mergeResultColumns();
	}

	#mergeResultColumns(): SandboxResultColumn[] {
		const byName = new Map<string, { column: SandboxResultColumn; query: string }>();
		for (const [query, columns] of this.#resultColumnsByQuery) {
			for (const column of columns) {
				const first = byName.get(column.name);
				if (!first) {
					byName.set(column.name, { column, query });
					continue;
				}
				if (first.query === query || sameType(first.column, column)) continue;
				if (this.#conflictsReported.has(column.name)) continue;
				this.#conflictsReported.add(column.name);
				this.options.report?.(
					`Column "${column.name}" is ${describeType(first.column)} in query "${first.query}" and ${describeType(column)} in query "${query}"; a selection on it is read as ${describeType(first.column)}. Alias one of them so each name has one type.`
				);
			}
		}
		return [...byName.values()].map(({ column }) => column);
	}

	/** The block's view of the page cross-filter; a fresh object whenever it changes, so a shallow diff posts it. */
	readonly state: SandboxCrossFilterState = $derived.by(() => ({
		active: this.binding.active,
		columns: [...this.binding.dimensions],
		selections: $state.snapshot(this.binding.peerSelections),
		anySelection: this.binding.active && (this.binding.filter?.hasSelections ?? false)
	}));

	#consumerFor(name: string): CrossFilterBinding {
		let consumer = this.#consumers.get(name);
		if (!consumer) {
			consumer = this.binding.consumerOn(() => name);
			this.#consumers.set(name, consumer);
		}
		return consumer;
	}

	/**
	 * The WHERE predicate other components' selections put on query `name`, resolved the way a
	 * built-in chart on `data=name` would be. Waits briefly while the metadata that resolves
	 * a column is still loading, then runs with whatever is known rather than never answering.
	 */
	async predicateFor(name: string, dialect: SqlDialect): Promise<string | undefined> {
		if (!this.binding.active) return undefined;
		const consumer = this.#consumerFor(name);
		const sleep =
			this.options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
		const deadline = Date.now() + PENDING_METADATA_TIMEOUT_MS;
		for (;;) {
			const predicate = consumer.predicateSql(dialect);
			if (predicate !== FILTER_PENDING) {
				this.#reportUnreached(name, consumer);
				return predicate;
			}
			if (Date.now() >= deadline) return undefined;
			await sleep(PENDING_METADATA_POLL_MS);
		}
	}

	readonly #unreachedReported = new Set<string>();

	// The one silent case left: a grouped query that lacks the selected column keeps every row while the page narrows.
	#reportUnreached(query: string, consumer: CrossFilterBinding): void {
		const filter = this.binding.filter;
		if (!filter || this.options.filtersItself?.(query, filter.id)) return;
		const returned = this.#resultColumnsByQuery.get(query)?.map((column) => column.name);
		for (const selection of filter.selections) {
			if (filter.isAppliedBy(consumer, selection)) continue;
			const names = selection.columns.map((column) => column.name);
			const missing = returned ? names.filter((name) => !returned.includes(name)) : names;
			// The query does return the column and still could not match it: not the grouped-query case, so no claim about it.
			if (missing.length === 0) continue;
			const key = `${query}\u0000${names.join('\u0000')}`;
			if (this.#unreachedReported.has(key)) continue;
			this.#unreachedReported.add(key);
			const quote = (list: readonly string[]) => list.map((name) => `"${name}"`).join(', ');
			this.options.report?.(
				`Selection on ${quote(names)} does not reach query "${query}": it returns no ${quote(missing)} column, so its rows stay unfiltered. Aggregate in the block from a row-level query, or add {{cross_filter}} to the query.`
			);
		}
	}

	#burstWindowStart = Number.NEGATIVE_INFINITY;
	#burstCount = 0;
	#burstDeferred: SandboxCrossFilterMessage | undefined;
	#burstFlushScheduled = false;
	#burstReported = false;

	/**
	 * A frame that selects in a loop would re-run every query on the page per call. Within the budget calls apply as they
	 * arrive; past it the latest call waits for the window to end, so a brush still lands on its final position.
	 */
	handleMessage(message: { type: string } & Record<string, unknown>): boolean {
		if (!isSandboxCrossFilterMessage(message)) return false;
		if (this.#disposed) return true;
		const now = this.options.now?.() ?? Date.now();
		if (now - this.#burstWindowStart >= BURST_WINDOW_MS) {
			this.#burstWindowStart = now;
			this.#burstCount = 0;
		}
		if (++this.#burstCount <= BURST_BUDGET) {
			this.#apply(message);
			return true;
		}
		this.#burstDeferred = message;
		if (!this.#burstReported) {
			this.#burstReported = true;
			this.options.report?.(
				`evidence.crossFilter: more than ${BURST_BUDGET} calls in ${BURST_WINDOW_MS} ms; only the latest is applied until the burst ends. Select once per gesture (on brush end, not on every move).`
			);
		}
		if (!this.#burstFlushScheduled) {
			this.#burstFlushScheduled = true;
			const schedule = this.options.schedule ?? ((cb, ms) => void setTimeout(cb, ms));
			schedule(() => this.#flushBurst(), BURST_WINDOW_MS - (now - this.#burstWindowStart));
		}
		return true;
	}

	#disposed = false;

	/** The block is gone: a call it deferred must not select on its behalf. */
	dispose(): void {
		this.#disposed = true;
		this.#burstDeferred = undefined;
	}

	#flushBurst(): void {
		this.#burstFlushScheduled = false;
		const deferred = this.#burstDeferred;
		this.#burstDeferred = undefined;
		if (!deferred || this.#disposed) return;
		this.#burstWindowStart = this.options.now?.() ?? Date.now();
		this.#burstCount = 1;
		this.#apply(deferred);
	}

	#apply(message: SandboxCrossFilterMessage): void {
		switch (message.type) {
			case 'cross-filter-select': {
				const validated = validateCrossFilterSelectMessage(message);
				if (validated) this.#select(validated.values, validated.multi);
				return;
			}
			case 'cross-filter-range': {
				const validated = validateCrossFilterRangeMessage(message);
				if (validated)
					this.#selectRange(validated.column, validated.from, validated.to, validated.exclusiveEnd);
				return;
			}
			case 'cross-filter-clear': {
				if (validateCrossFilterClearMessage(message)) this.binding.clear();
				return;
			}
		}
	}

	#notSelectable(method: string): boolean {
		if (this.binding.canSelect) return false;
		this.options.report?.(
			this.binding.active
				? `evidence.crossFilter.${method}(…): set cross_filter_columns=["column", …] on the tag to say which fields this block selects on.`
				: `evidence.crossFilter.${method}(…): cross-filtering is not on for this block. Add cross_filter=true to the tag or cross_filter: true to the page frontmatter.`
		);
		return true;
	}

	// A selection on a name no query returns would sit in the URL filtering nothing, with no pill to clear it.
	#unresolvable(method: string, columns: readonly string[]): boolean {
		const missing = columns.filter((column) => !this.binding.canResolve(column));
		if (missing.length === 0) return false;
		const list = missing.map((name) => `"${name}"`).join(', ');
		this.options.report?.(
			`evidence.crossFilter.${method}(…): no query on this page returns ${list}, so a selection on it would filter nothing. Select on a column one of the page's queries returns, or add it to one.`
		);
		return true;
	}

	// The same bar the deep link holds values to: a frame's value never carries a templating sentinel.
	#reserved(method: string, values: readonly unknown[]): boolean {
		if (!values.some((v) => typeof v === 'string' && [...v].some(isSqlSentinelChar))) return false;
		this.options.report?.(
			`evidence.crossFilter.${method}(…): a value contains a reserved character (NUL or U+E000–U+E003), so it was not selected.`
		);
		return true;
	}

	#select(values: Record<string, unknown>, multi: boolean): void {
		if (this.#notSelectable('select')) return;
		const columns = Object.keys(values).filter((key) => this.binding.dimensions.includes(key));
		if (columns.length === 0) {
			this.options.report?.(
				`evidence.crossFilter.select(…): none of the values' keys (${Object.keys(values).join(', ')}) is in cross_filter_columns (${this.binding.dimensions.join(', ')}).`
			);
			return;
		}
		if (this.#unresolvable('select', columns)) return;
		if (
			this.#reserved(
				'select',
				columns.map((column) => values[column])
			)
		)
			return;
		if (!this.binding.toggle(values, { multi, columns })) {
			this.options.report?.(
				`evidence.crossFilter.select(…): the values for ${columns.join(', ')} could not be selected.`
			);
		}
	}

	#selectRange(column: string, from: unknown, to: unknown, exclusiveEnd: boolean): void {
		if (this.#notSelectable('selectRange')) return;
		if (!this.binding.dimensions.includes(column)) {
			this.options.report?.(
				`evidence.crossFilter.selectRange("${column}", …): "${column}" is not in cross_filter_columns (${this.binding.dimensions.join(', ')}).`
			);
			return;
		}
		if (this.#unresolvable('selectRange', [column])) return;
		if (this.#reserved('selectRange', [from, to])) return;
		if (!this.binding.selectRanges([{ column, from, to, exclusiveEnd }])) {
			this.options.report?.(
				`evidence.crossFilter.selectRange("${column}", …): from and to must be numbers, dates or strings.`
			);
		}
	}
}
