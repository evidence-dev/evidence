import type { Filters } from '../Filters.svelte';
import type { Connection } from '../connection';
import type { SqlDialect, TimestampKind } from '../sql-dialect';
import type { QueryDependencies } from '../Query.svelte';
import {
	FILTER_PENDING,
	type FilterPending,
	type InlineFilterPredicate,
	type ProcessedColumns
} from '../user-components/common/sql-options';
import type { InlineQueries } from '../user-components/common/inline-queries';
import { getPageFiltersContext } from '../page-filters-context';
import { getInlineQueriesContext } from '../user-components/common/inline-queries';
import {
	getInlineQueryMetadataContext,
	type InlineQueryMetadata
} from '../metadata/inline-query-metadata.svelte';
import { resolveCatalogTable } from '../metadata/resolve-table';
import { getComponentWrapperContext } from '../user-components/common/component-wrapper-context';
import { getRepeatContext, repeatScopeKey } from '../user-components/tags/repeat/repeat-context';
import {
	CrossFilter,
	crossFilterIdForGroup,
	DEFAULT_CROSS_FILTER_ID,
	type CrossFilterConsumer
} from './CrossFilter.svelte';
import {
	isInRange,
	isRangeSelection,
	normalizeCrossFilterScalar,
	hasTuple,
	selectionKey,
	tupleKey,
	type CrossFilterColumn,
	type CrossFilterGrain,
	type CrossFilterRange,
	type CrossFilterScalar,
	type CrossFilterSelection,
	type CrossFilterTupleSelection
} from './cross-filter-values';
import type { CrossFilterAttributeValue } from './cross-filter-attribute';
import { logger } from '../shims/logger';
import { generateStructuredAlias } from '../user-components/common/sql-expression-utils';

/** Page-level services a binding needs; captured once at setup because models have no context access later. */
export type CrossFilterEnv = {
	/** Filter collections in scope (repeat, page, …); cross-filters are looked up across all of them. */
	filterContexts: readonly (Filters | undefined)[];
	/** Column names of `table` on `connection`; `undefined` when no catalog knows it, pending while one is still loading. */
	tableColumns: (
		table: string | undefined,
		connection: Connection
	) => readonly string[] | undefined | FilterPending;
	/** Warehouse type of `column` in `table`, when metadata knows it. */
	tableColumnType?: (
		table: string | undefined,
		connection: Connection,
		column: string
	) => string | undefined;
};

function buildEnv(
	filterContexts: readonly (Filters | undefined)[],
	inlineQueries: InlineQueries | undefined,
	inlineQueryMetadata: InlineQueryMetadata | undefined
): CrossFilterEnv {
	const resolveTable = (table: string, connection: Connection) => {
		// Resolve like charts/validation do — strip a `connection:` prefix, then
		// case-insensitive + schema-aware — so `orders` finds `PUBLIC.ORDERS`.
		const catalogName = inlineQueries?.splitConnectionPrefix(table).table ?? table;
		let catalog: Connection['catalog'];
		try {
			catalog = connection.catalog;
		} catch {
			catalog = undefined;
		}
		// Execution lets a page query shadow a same-named catalog table, so its columns win.
		const shadowsCatalog =
			typeof inlineQueries?.getRaw === 'function' && inlineQueries.getRaw(table) !== undefined;
		const tableMetadata =
			(catalog && !shadowsCatalog ? resolveCatalogTable(catalog, catalogName) : undefined) ??
			inlineQueryMetadata?.getTable(catalogName);
		return { catalogName, catalog, tableMetadata };
	};
	return {
		filterContexts,
		tableColumnType: (table, connection, column) =>
			table
				? resolveTable(table, connection).tableMetadata?.columns.find((c) => c.name === column)
						?.type
				: undefined,
		tableColumns: (table, connection) => {
			if (!table) return undefined;
			const { catalogName, catalog, tableMetadata } = resolveTable(table, connection);
			if (tableMetadata) return tableMetadata.columns.map((column) => column.name);
			// Wait only for metadata that is guaranteed to arrive: a public inline query
			// during the first `loadAll` pass or a catalog on its first load. Scoped
			// `<tag>:<query>` names are never described, a query the pass skipped (its
			// filter is still empty) or failed to describe gets no table, and a failing
			// catalog retries for a minute — none of these may hold a query.
			if (
				inlineQueryMetadata &&
				!inlineQueryMetadata.initialized &&
				inlineQueries?.getPublicNames().includes(catalogName)
			)
				return FILTER_PENDING;
			if (catalog?.loading && !catalog.loadFailed) return FILTER_PENDING;
			return undefined;
		}
	};
}

function tryContext<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch {
		return undefined;
	}
}

/** Read the contexts a binding depends on. Call during component setup only. */
export function createCrossFilterEnv(): CrossFilterEnv {
	const pageFilters = tryContext(getPageFiltersContext);
	const repeatFilters = tryContext(getRepeatContext)?.filters;
	return buildEnv(
		[repeatFilters, pageFilters],
		tryContext(getInlineQueriesContext),
		tryContext(getInlineQueryMetadataContext)
	);
}

/** Build the env from a model's query deps, for models created outside component setup (SSR). */
export function createCrossFilterEnvFromDeps(deps: QueryDependencies): CrossFilterEnv {
	return buildEnv(deps.filterContexts ?? [], deps.inlineQueries, deps.inlineQueryMetadata);
}

function findFilter(env: CrossFilterEnv, id: string): CrossFilter | undefined {
	for (const context of env.filterContexts) {
		const filter = context?.get(id);
		if (filter instanceof CrossFilter) return filter;
	}
	return undefined;
}

// Authors name a column as they wrote it (`x="order_date"`); a date grain or range suffixes the rendered alias.
function columnMatchesName(column: CrossFilterSourceColumn, name: string): boolean {
	if (column.alias === name) return true;
	const base = generateStructuredAlias(name);
	return base !== '' && (column.alias === base || column.alias.startsWith(`${base}__`));
}

/** A dimension the source component can select marks on. */
export type CrossFilterSourceColumn = {
	/** Rendered alias — the key mark values are read under. */
	alias: string;
	/** The SELECT expression without alias, registered so peers on the same `data` can reuse it. */
	sql: string;
	/** Left out of the default click key: its values may not compare equal after a round trip through JS. */
	inexact?: boolean;
};

/** A brushed span on one dimension; `bucket` is the grain an `exclusiveEnd` snapped to. */
export type CrossFilterRangeInput = {
	column?: string;
	from: unknown;
	to: unknown;
	exclusiveEnd?: boolean;
	bucket?: CrossFilterGrain;
};

export type CrossFilterBindingDeps = {
	env: CrossFilterEnv;
	/** The component's `cross_filter` attribute. */
	enabled: () => CrossFilterAttributeValue;
	/** Stable component key (source-location id), used to exclude a component's own selection. */
	source: () => string | undefined;
	data: () => string | undefined;
	connection: () => Connection;
	/** Source-side dimensions, in tuple order. Empty for consume-only components. */
	columns?: () => CrossFilterSourceColumn[];
	/** Date bucket the first dimension is plotted at, so the selection bar formats it like the axis. */
	grain?: () => CrossFilterGrain | undefined;
	/** The source query's result columns, whose warehouse types say how time-zone-aware values were rendered. */
	resultColumns?: () =>
		| readonly { name: string; clickhouseType?: string; jsType?: string }[]
		| undefined;
	/** The `cross_filter_columns` attribute; defaults to every dimension. */
	selectColumns?: () => readonly string[] | undefined;
	/** `subset` (charts, maps): highlight any selection this component can show. `exact` (tables): only its own row shape. */
	peerRule?: () => 'subset' | 'exact';
};

/** One component's handle on the page cross-filter; doubles as an `InlineFilterPredicate` so it drops into `filterIds`. */
export class CrossFilterBinding implements InlineFilterPredicate {
	constructor(private readonly deps: CrossFilterBindingDeps) {}

	readonly #filterId: string = $derived.by(() => {
		const enabled = this.deps.enabled();
		return crossFilterIdForGroup(typeof enabled === 'string' ? enabled : undefined);
	});

	/** The group's filter, if the page registered one. */
	readonly filter: CrossFilter | undefined = $derived.by(() =>
		findFilter(this.deps.env, this.#filterId)
	);

	/** Attribute `true`/group wins; `false` opts out; unset defers to the page-wide toggle. */
	readonly enabled: boolean = $derived.by(() => {
		const attr = this.deps.enabled();
		if (attr === false) return false;
		if (attr === true || (typeof attr === 'string' && attr.length > 0)) return true;
		return findFilter(this.deps.env, DEFAULT_CROSS_FILTER_ID)?.pageWide === true;
	});

	readonly active: boolean = $derived(this.enabled && this.filter !== undefined);

	readonly sourceColumns: CrossFilterSourceColumn[] = $derived.by(
		() => this.deps.columns?.() ?? []
	);

	/** Can this component make selections (enabled, registered, and has dimensions to select on)? */
	readonly canSelect: boolean = $derived(this.active && this.sourceColumns.length > 0);

	get source(): string | undefined {
		return this.deps.source();
	}

	/** This component's dimension aliases — what decides which selections it highlights. */
	readonly dimensions: string[] = $derived(this.sourceColumns.map((c) => c.alias));

	get peerRule(): 'subset' | 'exact' {
		return this.deps.peerRule?.() ?? 'subset';
	}

	// An exact-rule table's own row shape is what it clicks on, which `cross_filter_columns` can narrow.
	readonly #peerDimensions: string[] = $derived.by(() => {
		if (this.peerRule !== 'exact') return this.dimensions;
		if (this.clickColumns.length > 0) return this.clickColumns.map((c) => c.alias);
		// A `select *` table learns its columns from its first result; until then an explicit
		// cross_filter_columns already names its row shape, so a selection on it must not filter that first query.
		const wanted = this.deps.selectColumns?.();
		if (this.sourceColumns.length === 0 && wanted && wanted.length > 0) return [...wanted];
		return this.dimensions;
	});

	#consumer(columns?: ProcessedColumns): CrossFilterConsumer {
		const data = this.deps.data();
		return {
			dimensions: this.#peerDimensions,
			peerRule: this.peerRule,
			data,
			tableColumns: this.deps.env.tableColumns(data, this.deps.connection()),
			tableColumnType: (name) =>
				this.deps.env.tableColumnType?.(data, this.deps.connection(), name),
			columns,
			key: this
		};
	}

	/** Everyone else's selections as a WHERE predicate for this component's query; pending while metadata it needs is loading. */
	predicateSql(
		dialect: SqlDialect,
		columns?: ProcessedColumns
	): string | undefined | FilterPending {
		if (!this.active || !this.filter) return undefined;
		return this.filter.predicateSqlFor(this.#consumer(columns), dialect);
	}

	/** Whether some component on the page could filter by a selection on `name`. */
	canResolve(name: string): boolean {
		return this.filter?.canResolveColumn(name) ?? true;
	}

	/** Filters a query on another `data` exactly as this component is filtered — a chart's dynamic references. */
	consumerOn(data: () => string | undefined): CrossFilterBinding {
		const consumer = new CrossFilterBinding({ ...this.deps, data });
		this.#dependents.push(consumer);
		return consumer;
	}

	readonly #dependents: CrossFilterBinding[] = [];

	/** The component is gone: stop counting it (and its `consumerOn` references) as applying selections. */
	release() {
		for (const dependent of this.#dependents) dependent.release();
		this.filter?.releaseConsumer(this);
	}

	/** The component is back (a model's component re-entered an `if`): count what it last applied. */
	restore() {
		for (const dependent of this.#dependents) dependent.restore();
		this.filter?.restoreConsumer(this);
	}

	/** Keep the filter's knowledge of this source's expression columns current. Run inside `$effect`. */
	register(): (() => void) | undefined {
		const filter = this.filter;
		if (!this.canSelect || !filter) return undefined;
		return filter.registerSource({
			data: this.deps.data(),
			columns: Object.fromEntries(this.sourceColumns.map((c) => [c.alias, c.sql]))
		});
	}

	#columnDescriptors(
		columns: readonly CrossFilterSourceColumn[] = this.sourceColumns
	): CrossFilterColumn[] {
		return columns.map((c) => {
			const column: CrossFilterColumn =
				c.alias === c.sql ? { name: c.alias, raw: true } : { name: c.alias };
			const tz = this.#timestampKind(c.alias);
			if (tz) column.tz = tz;
			return column;
		});
	}

	#resultColumn(alias: string) {
		return this.deps.resultColumns?.()?.find((c) => c.name === alias);
	}

	#timestampKind(alias: string): TimestampKind | undefined {
		const type = this.#resultColumn(alias)?.clickhouseType;
		return type ? this.deps.connection().dialect.timestampKind?.(type) : undefined;
	}

	/** A mark's value for `alias`, normalized the way its result column type says. */
	#scalarFor(values: Record<string, unknown>, alias: string): CrossFilterScalar | undefined {
		return normalizeCrossFilterScalar(values[alias], this.#resultColumn(alias)?.jsType);
	}

	/** The source columns named by `names` (in source order); undefined if any isn't a dimension of this component. */
	#columnsNamed(names: readonly string[]): CrossFilterSourceColumn[] | undefined {
		const picked = this.sourceColumns.filter((c) => names.some((n) => columnMatchesName(c, n)));
		return picked.length === names.length ? picked : undefined;
	}

	// An invalid cross_filter_columns list yields [] so clicks select nothing, never something broader than asked.
	readonly clickColumns: CrossFilterSourceColumn[] = $derived.by(() => {
		const wanted = this.deps.selectColumns?.();
		// Inexact columns only select when named: a rounded float as an equality predicate empties every consumer.
		if (!wanted || wanted.length === 0) return this.sourceColumns.filter((c) => !c.inexact);
		const picked = this.#columnsNamed(wanted);
		if (!picked && this.sourceColumns.length > 0) {
			const known = this.sourceColumns.map((c) => c.alias);
			logger.warn(
				`cross_filter_columns ${JSON.stringify(wanted)} names a column that is not a dimension of this component (${known.join(', ')}); clicks will not select.`
			);
		}
		return picked ?? [];
	});

	/** Build the tuple for a mark from its row values (keyed by alias). Undefined if a dimension is missing. */
	tupleFor(
		values: Record<string, unknown>,
		columns: readonly CrossFilterSourceColumn[] = this.sourceColumns
	): CrossFilterScalar[] | undefined {
		const tuple: CrossFilterScalar[] = [];
		for (const column of columns) {
			const scalar = this.#scalarFor(values, column.alias);
			if (scalar === undefined) return undefined;
			tuple.push(scalar);
		}
		return tuple;
	}

	/** Plain click replaces, `multi` toggles; `columns` narrows the mark (an axis label selects a whole category). */
	toggle(
		values: Record<string, unknown>,
		opts: {
			multi: boolean;
			columns?: readonly string[];
			rows?: () => readonly Record<string, unknown>[];
			/** Other parts of the same visual (a map's layers), whose selections a plain click also replaces. */
			siblings?: () => readonly (CrossFilterBinding | undefined)[];
		}
	): boolean {
		const filter = this.filter;
		if (!this.canSelect || !filter) return false;
		const columns = opts.columns ? this.#columnsNamed(opts.columns) : this.clickColumns;
		if (!columns || columns.length === 0) return false;
		const tuple = this.tupleFor(values, columns);
		if (!tuple) return false;

		const clickedKey = selectionKey(columns.map((c) => ({ name: c.alias })));
		const others = this.peerSelections.filter((peer) => selectionKey(peer.columns) !== clickedKey);
		if (opts.multi && opts.rows && others.some((peer) => !isRangeSelection(peer))) {
			return this.#toggleAsMarks(opts.rows(), columns, tuple);
		}
		// A plain click replaces whatever this component was highlighting, whatever its shape.
		if (!opts.multi) {
			for (const peer of others) filter.clearSelection(peer.columns);
			for (const sibling of opts.siblings?.() ?? []) if (sibling !== this) sibling?.clear(this);
		}

		filter.toggleTuple(this.deps.data(), this.#columnDescriptors(columns), tuple, {
			multi: opts.multi,
			grain: columns[0] === this.sourceColumns[0] ? this.deps.grain?.() : undefined
		});
		return true;
	}

	// Mixing shapes (a category onto selected segments) is resolved by re-expressing everything as whole marks.
	#toggleAsMarks(
		rows: readonly Record<string, unknown>[],
		clickedColumns: readonly CrossFilterSourceColumn[],
		clicked: readonly CrossFilterScalar[]
	): boolean {
		const filter = this.filter;
		if (!filter) return false;
		const clickedKey = tupleKey(clicked);
		const covered = new Map<string, CrossFilterScalar[]>();
		const hit = new Map<string, CrossFilterScalar[]>();
		for (const row of rows) {
			const full = this.tupleFor(row);
			if (!full) continue;
			const key = tupleKey(full);
			if (this.isSelected(row)) covered.set(key, full);
			const part = this.tupleFor(row, clickedColumns);
			if (part && tupleKey(part) === clickedKey) hit.set(key, full);
		}
		const allHitSelected = hit.size > 0 && [...hit.keys()].every((k) => covered.has(k));
		for (const [key, mark] of hit) {
			if (allHitSelected) covered.delete(key);
			else covered.set(key, mark);
		}
		// Whole marks replace every peer selection this component was highlighting.
		for (const peer of this.peerSelections) filter.clearSelection(peer.columns);
		filter.setSelection(
			this.deps.data(),
			this.#columnDescriptors(),
			[...covered.values()],
			this.deps.grain?.()
		);
		return true;
	}

	/** Brush: replace this component's selection with a span on its first dimension. */
	selectRange(from: unknown, to: unknown, opts: { exclusiveEnd?: boolean } = {}): boolean {
		return this.selectRanges([{ from, to, exclusiveEnd: opts.exclusiveEnd }]);
	}

	/** Box brush: one span per listed dimension (default: the first). */
	selectRanges(ranges: readonly CrossFilterRangeInput[]): boolean {
		const filter = this.filter;
		if (!this.canSelect || !filter) return false;
		const resolved: { column: CrossFilterColumn; range: CrossFilterRange; first: boolean }[] = [];
		for (const r of ranges) {
			const source = r.column
				? this.sourceColumns.find((c) => c.alias === r.column)
				: this.sourceColumns[0];
			if (!source) return false;
			const lo = normalizeCrossFilterScalar(r.from, this.#resultColumn(source.alias)?.jsType);
			const hi = normalizeCrossFilterScalar(r.to, this.#resultColumn(source.alias)?.jsType);
			if (!isRangeBound(lo) || !isRangeBound(hi)) return false;
			const column = this.#columnDescriptors([source])[0];
			const range: CrossFilterRange = { from: lo, to: hi };
			if (r.exclusiveEnd) {
				range.exclusiveEnd = true;
				if (r.bucket && column.tz === 'utc') range.bucket = r.bucket;
			}
			resolved.push({ column, range, first: source === this.sourceColumns[0] });
		}
		if (resolved.length === 0) return false;
		// A brush is the whole of what this component selects; drop other peer shapes.
		for (const peer of this.peerSelections) filter.clearSelection(peer.columns);
		for (const { column, range, first } of resolved) {
			filter.setRangeSelection(
				this.deps.data(),
				column,
				range,
				first ? this.deps.grain?.() : undefined
			);
		}
		return true;
	}

	/** Every selection this component shows all the fields of — it highlights these instead of being filtered. */
	readonly peerSelections: CrossFilterSelection[] = $derived.by(() => {
		if (!this.active || !this.filter) return [];
		return this.filter.peerSelections(this.#peerDimensions, this.peerRule);
	});

	readonly peerTupleSelections: CrossFilterTupleSelection[] = $derived(
		this.peerSelections.filter((s): s is CrossFilterTupleSelection => !isRangeSelection(s))
	);

	/** Brushed ranges this component shows, keyed by dimension alias. */
	readonly peerRanges: ReadonlyMap<string, CrossFilterRange> = $derived.by(() => {
		const out = new Map<string, CrossFilterRange>();
		for (const s of this.peerSelections) {
			if (isRangeSelection(s)) out.set(s.columns[0].name, s.range);
		}
		return out;
	});

	/** A brushed range on this component's first dimension, if one is selected. */
	readonly peerRange: CrossFilterRange | undefined = $derived.by(() => {
		const first = this.sourceColumns[0]?.alias;
		return first === undefined ? undefined : this.peerRanges.get(first);
	});

	readonly hasPeerSelection: boolean = $derived(this.peerSelections.length > 0);

	/** Whether another component's selection narrows this component's query. */
	readonly filtered: boolean = $derived.by(() => {
		const filter = this.filter;
		if (!this.active || !filter) return false;
		return filter.selections.some(
			(s) => !this.peerSelections.includes(s) && filter.isAppliedBy(this, s)
		);
	});

	/** Whether a mark is in every peer selection — the highlight test. */
	isSelected(values: Record<string, unknown>): boolean {
		if (!this.hasPeerSelection) return false;
		return this.peerSelections.every((selection) => {
			if (isRangeSelection(selection)) {
				const scalar = this.#scalarFor(values, selection.columns[0].name);
				return scalar !== undefined && isInRange(scalar, selection.range);
			}
			const ordered = selection.columns.map((c) =>
				this.sourceColumns.find((s) => s.alias === c.name)
			);
			if (ordered.some((c) => c === undefined)) return false;
			const tuple = this.tupleFor(values, ordered as CrossFilterSourceColumn[]);
			return tuple !== undefined && hasTuple(selection.tuples, tuple);
		});
	}

	/** Clear every selection this component highlights (blank click, Escape on the chart), except those `keep` also highlights. */
	clear(keep?: CrossFilterBinding) {
		const filter = this.filter;
		if (!filter) return;
		const kept = keep?.filter === filter ? keep.peerSelections : [];
		for (const peer of this.peerSelections) {
			if (!kept.includes(peer)) filter.clearSelection(peer.columns);
		}
	}

	/** Query configs get logged (PostHog, logger); keep the binding's footprint to its identity. */
	toJSON() {
		return { crossFilter: this.#filterId, source: this.source, enabled: this.enabled };
	}
}

export type CreateCrossFilterBindingOptions = Omit<CrossFilterBindingDeps, 'env' | 'source'> & {
	/** Override the component-wrapper id. */
	source?: () => string | undefined;
};

/** Build a component's binding from its contexts; call during component setup. */
export function createCrossFilterBinding(
	options: CreateCrossFilterBindingOptions
): CrossFilterBinding {
	const env = createCrossFilterEnv();
	const wrapper = tryContext(getComponentWrapperContext);
	const binding = createBindingWithEnv(
		env,
		options.source ?? (() => wrapper?.getComponentId()),
		options
	);
	wrapper?.setCrossFilter?.(binding);
	releaseOnUnmount(binding);
	return binding;
}

/** Call during component setup. The effect reads nothing, so its teardown runs once, on unmount (never during SSR). */
export function releaseOnUnmount(binding: CrossFilterBinding) {
	$effect(() => {
		binding.restore();
		return () => binding.release();
	});
}

/**
 * Build a model's binding from its query deps and stable component id. Models are built for the
 * whole page before any component mounts, so the component that renders the model calls
 * `releaseOnUnmount` on it; the binding cannot attach its own cleanup here.
 */
export function createModelCrossFilterBinding(
	model: { deps: QueryDependencies; componentId: string | undefined },
	options: Omit<CrossFilterBindingDeps, 'env' | 'source'>
): CrossFilterBinding {
	return createBindingWithEnv(
		createCrossFilterEnvFromDeps(model.deps),
		() => model.componentId,
		options
	);
}

function createBindingWithEnv(
	env: CrossFilterEnv,
	source: () => string | undefined,
	options: Omit<CrossFilterBindingDeps, 'env' | 'source'>
): CrossFilterBinding {
	return new CrossFilterBinding({
		...options,
		env,
		source: () => {
			const base = source();
			if (base === undefined) return undefined;
			// The component wrapper already scopes its id inside a repeat; a model id is bare.
			const scope = repeatScopeKey(env.filterContexts);
			return scope && !base.endsWith(`@${scope}`) ? `${base}@${scope}` : base;
		}
	});
}

function isRangeBound(value: CrossFilterScalar | undefined): value is string | number {
	return typeof value === 'string' || typeof value === 'number';
}

/** Whether a pointer event asks for multi-select (Ctrl/Cmd/Shift-click). */
export function isMultiSelectEvent(
	event: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } | undefined | null
): boolean {
	return Boolean(event && (event.ctrlKey || event.metaKey || event.shiftKey));
}

/** Append a binding to an author's `filters=[...]` list so the query builder applies it. */
export function withCrossFilter(
	filterIds: readonly unknown[] | undefined,
	binding: CrossFilterBinding | undefined
): unknown[] {
	const ids = filterIds ? [...filterIds] : [];
	if (binding) ids.push(binding);
	return ids;
}

/**
 * A component's props with its binding appended to `filters`, for a `ComponentSql.queries`
 * call. The contract stays pure: the binding is just one more filter entry that
 * `processFilterIds` resolves when the query's SQL is generated.
 */
export function withCrossFilterProps<Props extends { filters?: unknown }>(
	props: Props,
	binding: CrossFilterBinding | undefined
): Props {
	if (!binding) return props;
	return {
		...props,
		filters: withCrossFilter(props.filters as readonly unknown[] | undefined, binding)
	};
}
