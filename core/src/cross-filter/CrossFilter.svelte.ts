import { SvelteMap } from 'svelte/reactivity';
import { Filter, type FilterDeps, type FilterInit } from '../Filter.svelte';
import { browser } from '../shims/env';
import { logger } from '../shims/logger';
import {
	defaultDialect,
	isSimpleIdentifier,
	type SqlDialect,
	type TimestampKind
} from '../sql-dialect';
import {
	FILTER_PENDING,
	type FilterPending,
	type ProcessedColumns
} from '../user-components/common/sql-options';
import { describeSelections } from './describe';
import {
	capSelections,
	crossFilterValueSchema,
	hasTuple,
	MAX_CROSS_FILTER_URL_LENGTH,
	MAX_CROSS_FILTER_VALUES,
	isPeer,
	isRangeSelection,
	selectionKey,
	projectTuples,
	renderRangePredicate,
	renderTuplePredicate,
	tupleKey,
	type CrossFilterColumn,
	type CrossFilterGrain,
	type CrossFilterRange,
	type CrossFilterRangeSelection,
	type CrossFilterScalar,
	type CrossFilterSelection,
	type CrossFilterTupleSelection,
	type CrossFilterValue
} from './cross-filter-values';

export const CROSS_FILTER_TAG = 'cross_filter';
export const DEFAULT_CROSS_FILTER_ID = 'cross_filter';

/** Filter id for a cross-filter group: the bare id for the default group, `cross_filter:<group>` otherwise. */
export function crossFilterIdForGroup(group: string | true | undefined): string {
	return typeof group === 'string' && group.length > 0 && group !== DEFAULT_CROSS_FILTER_ID
		? `${DEFAULT_CROSS_FILTER_ID}:${group}`
		: DEFAULT_CROSS_FILTER_ID;
}

/** The named group a filter id belongs to; `undefined` for the default group. */
export function crossFilterGroupOf(id: string): string | undefined {
	const prefix = `${DEFAULT_CROSS_FILTER_ID}:`;
	return id.startsWith(prefix) ? id.slice(prefix.length) : undefined;
}

/** `cross_filter` and `cross_filter:<group>` are the cross-filter's own ids and URL params. */
export function isReservedCrossFilterId(id: string): boolean {
	return id === DEFAULT_CROSS_FILTER_ID || id.startsWith(`${DEFAULT_CROSS_FILTER_ID}:`);
}

export type CrossFilterAttributes = {
	/** Set from frontmatter `cross_filter: true`: every data component on the page participates unless it opts out. */
	page_wide?: boolean;
};

/** What a component tells the filter about itself when it consumes the filter. */
export type CrossFilterConsumer = {
	/** Its dimension aliases. A selection on a subset (or, for `exact`, all) of these highlights here instead of filtering. */
	dimensions?: readonly string[];
	/** Charts and maps highlight any selection they can show; tables only their own row shape. */
	peerRule?: 'subset' | 'exact';
	/** Its `data=` as authored. */
	data?: string;
	/** Columns of its `data` table when metadata knows them; `undefined` when unknown; pending while that metadata is still loading. */
	tableColumns?: readonly string[] | FilterPending;
	/** Warehouse type of a `tableColumns` entry, when metadata knows it. */
	tableColumnType?: (name: string) => string | undefined;
	/** Its own SELECT list, so a shared alias resolves to the consumer's own expression. */
	columns?: ProcessedColumns;
	/** Only for `{{ cross_filter.filter }}`, where there is no consumer SELECT list to resolve against. */
	acceptRawAliases?: boolean;
	/** Stable identity across calls, so the filter knows which selections this consumer applies. */
	key?: object;
};

/** What a source registers so peers on the same `data` can filter on its expression columns. */
export type CrossFilterSourceInfo = {
	data?: string;
	/** alias → SQL expression (no alias) */
	columns: Record<string, string>;
};

/** Page-wide cross-filter state, one instance per group; selections are keyed by field set, not by the component that made them. */
export class CrossFilter extends Filter<CrossFilterValue> {
	// `selected` is structured data — only the predicate reads sensibly in a WHERE clause.
	static override defaultProperty = { sql: 'filter', text: 'literal', column: 'literal' };

	attributes: CrossFilterAttributes;

	readonly #sources = new SvelteMap<symbol, CrossFilterSourceInfo>();

	constructor(init: FilterInit<typeof CROSS_FILTER_TAG, CrossFilterAttributes>, deps: FilterDeps) {
		super(
			init.id,
			init.userComponentName,
			{
				initialValue: undefined,
				queryOnly: true,
				serialize: (value) => {
					const capped = value ? capSelections(value).selections : [];
					return capped.length > 0 ? JSON.stringify(capped) : undefined;
				},
				deserialize: (raw) => {
					if (!raw.startsWith('[')) return undefined;
					if (raw.length > MAX_CROSS_FILTER_URL_LENGTH) {
						logger.warn(
							`Ignoring ?cross_filter=: ${raw.length.toLocaleString('en-US')} characters is past the ${MAX_CROSS_FILTER_URL_LENGTH.toLocaleString('en-US')} this page reads.`
						);
						return undefined;
					}
					try {
						const parsed = crossFilterValueSchema.safeParse(JSON.parse(raw));
						if (parsed.success) return withinLimit(parsed.data);
						const issue = parsed.error.issues[0];
						const at = issue?.path.length ? ` at ${issue.path.join('.')}` : '';
						logger.warn(`Ignoring ?cross_filter=: ${issue?.message ?? 'invalid'}${at}.`);
					} catch (err) {
						logger.warn(
							`Ignoring ?cross_filter=: ${err instanceof Error ? err.message : 'not JSON'}.`
						);
					}
					return undefined;
				}
			},
			deps
		);
		this.attributes = $state(init.attributes ?? {});
	}

	override setFromScript(value: unknown): string | undefined {
		if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) {
			this.value = undefined;
			return undefined;
		}
		const parsed = crossFilterValueSchema.safeParse(value);
		if (!parsed.success) {
			const issue = parsed.error.issues[0];
			const at = issue?.path.length ? ` at ${issue.path.join('.')}` : '';
			return `expected an array of selections like [{ columns: [{ name: "state" }], tuples: [["Maryland"]] }] — ${issue?.message ?? 'invalid'}${at}`;
		}
		this.value = withinLimit(parsed.data);
		return undefined;
	}

	get pageWide(): boolean {
		return this.attributes.page_wide === true;
	}

	get selections(): CrossFilterSelection[] {
		return this.value ?? [];
	}

	get hasSelections(): boolean {
		return this.selections.length > 0;
	}

	/** The selection on exactly these fields (any order), if there is one. */
	selectionFor(columns: readonly { name: string }[]): CrossFilterSelection | undefined {
		const key = selectionKey(columns);
		return this.selections.find((s) => selectionKey(s.columns) === key);
	}

	/** Selections a component with these dimensions highlights rather than filters by. */
	peerSelections(
		dimensions: readonly string[],
		rule: 'subset' | 'exact' = 'subset'
	): CrossFilterSelection[] {
		return this.selections.filter((s) => isPeer(s.columns, dimensions, rule));
	}

	/** Returns the unregister for this registration only: a partial included twice shares its component id. */
	registerSource(info: CrossFilterSourceInfo): () => void {
		const key = Symbol();
		this.#sources.set(key, info);
		return () => this.#sources.delete(key);
	}

	/** Replace the selection on `columns`; an empty tuple list removes it. */
	setSelection(
		data: string | undefined,
		columns: CrossFilterColumn[],
		tuples: CrossFilterScalar[][],
		grain?: CrossFilterGrain
	) {
		if (tuples.length === 0 || columns.length === 0) {
			this.#replaceSelection(columns, undefined);
			return;
		}
		const selection: CrossFilterTupleSelection = { data, columns, tuples };
		if (grain) selection.grain = grain;
		this.#replaceSelection(columns, selection);
	}

	/** Replace the selection on `column` with a brushed span. */
	setRangeSelection(
		data: string | undefined,
		column: CrossFilterColumn,
		range: CrossFilterRange,
		grain?: CrossFilterGrain
	) {
		const selection: CrossFilterRangeSelection = { data, columns: [column], range };
		if (grain) selection.grain = grain;
		this.#replaceSelection([column], selection);
	}

	#replaceSelection(
		columns: readonly { name: string }[],
		selection: CrossFilterSelection | undefined
	) {
		const key = selectionKey(columns);
		const rest = this.selections.filter((s) => selectionKey(s.columns) !== key);
		this.value = withinLimit(selection ? [...rest, selection] : rest);
	}

	rangeSelectionFor(columns: readonly { name: string }[]): CrossFilterRangeSelection | undefined {
		const selection = this.selectionFor(columns);
		return selection && isRangeSelection(selection) ? selection : undefined;
	}

	tupleSelectionFor(columns: readonly { name: string }[]): CrossFilterTupleSelection | undefined {
		const selection = this.selectionFor(columns);
		return selection && !isRangeSelection(selection) ? selection : undefined;
	}

	/** Plain click selects just this mark (or clears if it already was the selection); `multi` toggles it. */
	toggleTuple(
		data: string | undefined,
		columns: CrossFilterColumn[],
		tuple: CrossFilterScalar[],
		opts: { multi: boolean; grain?: CrossFilterGrain }
	) {
		const existing = this.tupleSelectionFor(columns);
		const current = existing ? realignTuples(existing, columns) : [];
		const key = tupleKey(tuple);
		const isSelected = current.some((t) => tupleKey(t) === key);

		let next: CrossFilterScalar[][];
		if (opts.multi && isSelected) {
			next = current.filter((t) => tupleKey(t) !== key);
		} else if (opts.multi) {
			next = [...current, tuple];
		} else if (isSelected && current.length === 1) {
			next = [];
		} else {
			next = [tuple];
		}
		this.setSelection(data, columns, next, opts.grain ?? existing?.grain);
	}

	isTupleSelected(
		columns: readonly { name: string }[],
		tuple: readonly CrossFilterScalar[]
	): boolean {
		const selection = this.tupleSelectionFor(columns);
		return selection ? hasTuple(selection.tuples, tuple) : false;
	}

	clearSelection(columns: readonly { name: string }[]) {
		this.#replaceSelection(columns, undefined);
	}

	clearAll() {
		this.value = undefined;
	}

	/** The predicate a specific consumer should apply — every selection it is not a peer of. */
	predicateSqlFor(
		consumer: CrossFilterConsumer,
		dialect?: SqlDialect
	): string | undefined | FilterPending {
		const d = dialect ?? this.dialect ?? defaultDialect;
		const parts: string[] = [];
		const applied = new Set<string>();
		let pending = false;
		for (const selection of this.selections) {
			const key = selectionKey(selection.columns);
			if (
				consumer.dimensions &&
				isPeer(selection.columns, consumer.dimensions, consumer.peerRule)
			) {
				applied.add(key);
				continue;
			}
			const sql = this.#selectionSql(selection, consumer, d);
			if (sql === FILTER_PENDING) pending = true;
			if (sql) applied.add(key);
			if (typeof sql === 'string') parts.push(sql);
		}
		if (consumer.key) {
			this.#recordApplied(consumer.key, applied);
			this.#recordResolvable(consumer.key, consumer);
		}
		if (pending) return FILTER_PENDING;
		return parts.length > 0 ? parts.join(' AND ') : undefined;
	}

	// Column names each consumer could resolve a selection against (upper-cased, so a
	// case-folding warehouse still matches); `undefined` while that is not knowable.
	readonly #resolvableBy = new Map<object, ReadonlySet<string> | undefined>();

	#recordResolvable(key: object, consumer: CrossFilterConsumer) {
		// Without the query's column list, a raw same-`data` name still resolves: not knowable.
		if (consumer.acceptRawAliases || !Array.isArray(consumer.tableColumns)) {
			this.#resolvableBy.set(key, undefined);
			return;
		}
		const names = new Set<string>();
		for (const name of consumer.tableColumns) names.add(name.toUpperCase());
		for (const column of consumer.columns ?? [])
			if (!column.hasAgg) names.add(column.alias.toUpperCase());
		this.#resolvableBy.set(key, names);
	}

	/**
	 * Whether some component on the page could filter by a selection on `name`. True until any
	 * has asked, and while one is still waiting for metadata: a block that selects on a name no
	 * query returns is told so instead of writing a selection nothing applies.
	 */
	canResolveColumn(name: string): boolean {
		if (this.#resolvableBy.size === 0) return true;
		const wanted = name.toUpperCase();
		for (const names of this.#resolvableBy.values())
			if (names === undefined || names.has(wanted)) return true;
		return false;
	}

	// Listed by id in `filters=[...]` there is no consumer to exclude peers or resolve columns for; components apply it through their binding.
	override predicateSql(): string | undefined {
		return undefined;
	}

	#templatePredicate(): string | undefined {
		const sql = this.predicateSqlFor({ acceptRawAliases: true, key: this });
		return sql === FILTER_PENDING ? undefined : sql;
	}

	// Recorded inside consumers' `$derived` queries, where state can't be written; readers see it a microtask later.
	readonly #appliedBy = new Map<object, ReadonlySet<string>>();
	#appliedVersion = $state(0);
	#notifyScheduled = false;

	#recordApplied(consumer: object, applied: ReadonlySet<string>) {
		const previous = this.#appliedBy.get(consumer);
		if (previous && previous.size === applied.size && [...applied].every((k) => previous.has(k)))
			return;
		this.#appliedBy.set(consumer, applied);
		this.#scheduleAppliedNotify();
	}

	// What unmounted consumers last applied, so a model whose component re-enters an `if` counts again without re-querying.
	readonly #released = new Map<object, ReadonlySet<string>>();

	/** Forget a consumer that has unmounted, so it no longer counts towards `isApplied`. */
	releaseConsumer(consumer: object) {
		const applied = this.#appliedBy.get(consumer);
		if (!applied) return;
		this.#appliedBy.delete(consumer);
		this.#resolvableBy.delete(consumer);
		this.#released.set(consumer, applied);
		this.#scheduleAppliedNotify();
	}

	/** Count a released consumer again; its next query result overwrites what it applied. */
	restoreConsumer(consumer: object) {
		const applied = this.#released.get(consumer);
		if (!applied) return;
		this.#released.delete(consumer);
		this.#appliedBy.set(consumer, applied);
		this.#scheduleAppliedNotify();
	}

	#scheduleAppliedNotify() {
		if (this.#notifyScheduled) return;
		this.#notifyScheduled = true;
		queueMicrotask(() => {
			this.#notifyScheduled = false;
			this.#appliedVersion++;
		});
	}

	/** Whether some component on the page filters or highlights by `selection`; true until any has asked. */
	isApplied(selection: CrossFilterSelection): boolean {
		void this.#appliedVersion;
		if (this.#appliedBy.size === 0) return true;
		const key = selectionKey(selection.columns);
		for (const applied of this.#appliedBy.values()) if (applied.has(key)) return true;
		return false;
	}

	/** Whether `consumer`'s last query filtered or highlighted by `selection`. */
	isAppliedBy(consumer: object, selection: CrossFilterSelection): boolean {
		void this.#appliedVersion;
		return this.#appliedBy.get(consumer)?.has(selectionKey(selection.columns)) ?? false;
	}

	get templateValues(): Record<string, unknown> {
		const selections = this.selections;
		return {
			// Not `true`: T-SQL has no boolean literal.
			filter: this.#templatePredicate() ?? '1=1',
			selected: selections,
			literal: describeSelections(selections)
		};
	}

	#selectionSql(
		selection: CrossFilterSelection,
		consumer: CrossFilterConsumer,
		dialect: SqlDialect
	): string | undefined | FilterPending {
		if (isRangeSelection(selection)) {
			const column = selection.columns[0];
			const resolved = this.#resolveColumn(column, selection, consumer, dialect);
			if (resolved === FILTER_PENDING) return FILTER_PENDING;
			if (resolved === undefined) return undefined;
			return renderRangePredicate(resolved.expr, selection.range, dialect, resolved.tz);
		}
		const exprs: string[] = [];
		const timeZones: (TimestampKind | undefined)[] = [];
		const keep: number[] = [];
		for (const [i, column] of selection.columns.entries()) {
			const resolved = this.#resolveColumn(column, selection, consumer, dialect);
			if (resolved === FILTER_PENDING) return FILTER_PENDING;
			if (resolved === undefined) continue;
			exprs.push(resolved.expr);
			timeZones.push(resolved.tz);
			keep.push(i);
		}
		if (exprs.length === 0) return undefined;
		return renderTuplePredicate(exprs, projectTuples(selection.tuples, keep), dialect, timeZones);
	}

	#registeredExpression(data: string, name: string): string | undefined {
		for (const info of this.#sources.values()) {
			// `hasOwn`: a URL name like `constructor` must not resolve to an Object.prototype member.
			if (info.data === data && Object.hasOwn(info.columns, name)) return info.columns[name];
		}
		return undefined;
	}

	// `tz`: the source's hint where the consumer reads the source's own column, else the consumer
	// column's own kind when metadata knows its type. Unknown stays plain: the same name may be
	// text, which a typed instant literal would break.
	#resolveColumn(
		column: CrossFilterColumn,
		selection: CrossFilterSelection,
		consumer: CrossFilterConsumer,
		dialect: SqlDialect
	): ResolvedColumn | undefined | FilterPending {
		const sameData =
			selection.data !== undefined &&
			consumer.data !== undefined &&
			selection.data === consumer.data;
		const registered = sameData
			? this.#registeredExpression(selection.data!, column.name)
			: undefined;
		const tableColumns =
			consumer.tableColumns && consumer.tableColumns !== FILTER_PENDING
				? consumer.tableColumns
				: undefined;
		const findTableColumn = (name: string) =>
			dialect.caseInsensitiveIdentifiers
				? tableColumns?.find((c) => c.toUpperCase() === name.toUpperCase())
				: tableColumns?.find((c) => c === name);
		const kindOf = (name: string | undefined) => {
			const type = name === undefined ? undefined : consumer.tableColumnType?.(name);
			return type ? dialect.timestampKind?.(type) : undefined;
		};

		const own = consumer.columns?.find((c) => c.alias === column.name && !c.hasAgg);
		if (own) {
			const sql = own.sqlWithoutAlias;
			const sameColumn =
				sameData &&
				(registered !== undefined ? sql === registered : !!column.raw && sql === column.name);
			const tz = sameColumn ? column.tz : kindOf(findTableColumn(sql));
			return { expr: groupExpression(sql), tz };
		}

		if (registered) return { expr: groupExpression(registered), tz: column.tz };

		if (tableColumns) {
			const known = findTableColumn(column.name);
			if (known !== undefined)
				return withExpr(
					quoteColumnName(known, dialect, { stored: true }),
					sameData && column.raw ? column.tz : kindOf(known)
				);
			// The catalog knows this table and it lacks the column — a registered
			// expression (above) was the only other legitimate route.
			return undefined;
		}

		// Metadata that could still resolve it is on its way: hold the query rather than run it
		// unfiltered — or, for a raw name from the URL, with a column the table may not have.
		if (consumer.tableColumns === FILTER_PENDING) return FILTER_PENDING;
		if ((sameData || consumer.acceptRawAliases) && column.raw)
			return withExpr(quoteColumnName(column.name, dialect), sameData ? column.tz : undefined);
		return undefined;
	}
}

type ResolvedColumn = { expr: string; tz: TimestampKind | undefined };

function withExpr(
	expr: string | undefined,
	tz: TimestampKind | undefined
): ResolvedColumn | undefined {
	return expr === undefined ? undefined : { expr, tz };
}

/** `selections` held to the value cap — the overflow is dropped with a notice — or `undefined` when empty. */
function withinLimit(selections: readonly CrossFilterSelection[]): CrossFilterValue | undefined {
	const capped = capSelections(selections);
	if (capped.truncated && browser) {
		// Deferred: a deep link is read while the filter tree is built, where state can't be written.
		// Imported lazily: schemas reach this module via validators, and the docs build can't load svelte-sonner.
		setTimeout(() => {
			void import('svelte-sonner').then(({ toast }) =>
				toast.info(
					`Selections are limited to ${MAX_CROSS_FILTER_VALUES.toLocaleString('en-US')} values`,
					{ id: SELECTION_LIMIT_TOAST }
				)
			);
		});
	}
	return capped.selections.length > 0 ? capped.selections : undefined;
}

const SELECTION_LIMIT_TOAST = 'cross-filter-selection-limit';

// An author expression can carry a top-level OR; ungrouped, `a OR b = 'x' AND …` escapes the AND.
function groupExpression(expr: string): string {
	return isSimpleIdentifier(expr) ? expr : `(${expr})`;
}

// URL-supplied names land in identifier position; backslashes are rejected where a dialect honours them inside quotes.
// A `stored` catalog spelling is quoted where bare would fold it (Snowflake `state`); a raw alias stays as written.
function quoteColumnName(
	name: string,
	dialect: SqlDialect,
	opts: { stored?: boolean } = {}
): string | undefined {
	if (name.includes('\\') && dialect.escapesBackslashInIdentifiers) return undefined;
	// Backtick-quoting dialects strip a backtick they can't escape, which would silently rename the column.
	if (name.includes('`') && !dialect.quoteAlias(name).slice(1, -1).includes('`')) return undefined;
	if (!opts.stored && isSimpleIdentifier(name)) return name;
	return dialect.quoteIdentifierIfNeeded(name);
}

/** `existing.tuples` re-ordered to `columns` (same fields, possibly another order). */
function realignTuples(
	existing: CrossFilterTupleSelection,
	columns: readonly CrossFilterColumn[]
): CrossFilterScalar[][] {
	const order = columns.map((c) => existing.columns.findIndex((e) => e.name === c.name));
	if (order.every((i, at) => i === at)) return existing.tuples;
	return existing.tuples.map((t) => order.map((i) => t[i]));
}
