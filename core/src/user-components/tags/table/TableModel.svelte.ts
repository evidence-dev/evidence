import { Query, type SerializedQuery } from '../../../Query.svelte';
import { type UserComponentProps } from '../../types';
import type { schema } from './schema';
import type { UnifiedColumnDefinition } from './unified-column-definition.types';
import type { ProcessedColumnExpression } from '../../common/sql-expression-utils';
import type { SQLQueryConfig } from '../../common/sql-options';
import { getMostGranularDateGrain } from './table-comparisons';
import { DimensionModel } from './dimension/DimensionModel.svelte';
import { MeasureModel } from './measure/MeasureModel.svelte';
import {
	UserComponentModel,
	type WithDefaults,
	type UserComponentModelInit
} from '../../UserComponentModel';
import { PivotModel } from './pivot/PivotModel.svelte';
import { logger } from '../../../shims/logger';
import {
	createModelCrossFilterBinding,
	withCrossFilterProps,
	type CrossFilterBinding,
	type CrossFilterSourceColumn
} from '../../../cross-filter/cross-filter-binding.svelte';
import { isExactMatchColumn } from '../../../cross-filter/cross-filter-values';
import { stableQueries } from '../../component-sql';
import { RowChunks } from './row-chunks.svelte';
import type { DataPoint } from '../../types';
import {
	tableSql,
	resolveTableSqlInputs,
	resolveTableClauses,
	resolveTableSearchColumns,
	type TableChildTag,
	type TableSqlProps,
	type TableSqlState
} from './sql';

type TableAttributes = UserComponentProps<typeof schema>;

/** Rows per request when a table that is too large to load whole scrolls instead of paging. */
const SCROLL_CHUNK_ROWS = 500;

type SerializedTableModel = {
	page: number;
	query: SerializedQuery;
};

type TableModelGenerics = WithDefaults<{
	Attributes: TableAttributes;
	Serialized: SerializedTableModel;
	ValidChildren: [typeof DimensionModel, typeof MeasureModel, typeof PivotModel];
}>;

export class TableModel extends UserComponentModel<TableModelGenerics> {
	readonly query: Query;

	/** Rows loaded so far while scrolling a server-paged table. */
	readonly rowChunks: RowChunks<DataPoint>;

	/** Rows are the marks: clicking one selects its dimension values for the rest of the page. */
	readonly crossFilter: CrossFilterBinding;

	page: number = $state(0);

	order: string | undefined = $state();

	pageSizeOverride: number | undefined = $state(undefined);

	searchTerm: string = $state('');

	/** Paper can't scroll, so a printed table keeps its pages. */
	printing: boolean = $state(false);

	readonly infiniteScroll: boolean = $derived(
		Boolean(this.attributes.infinite_scroll) && !this.printing
	);

	/**
	 * Cached column names from the first successful query result.
	 * Used as the fallback for search columns on plain tables (no explicit dims/measures)
	 * to avoid a reactive cycle where searchColumns depends on query.result which
	 * depends on queryConfig which depends on searchColumns.
	 */
	private _cachedResultColumnNames: string[] = $state([]);
	private _cachedInexactColumnNames: ReadonlySet<string> = $state(new Set());

	constructor(init: UserComponentModelInit<TableModelGenerics>) {
		super(init, {
			validChildClasses: [DimensionModel, MeasureModel, PivotModel]
		});

		this.page = init.serialized?.page ?? 0;

		this.crossFilter = createModelCrossFilterBinding(this, {
			enabled: () => this.attributes.cross_filter,
			data: () => this.resolvedData || this.metricBase,
			connection: () => this.deps.connection,
			columns: () => this.crossFilterColumns,
			resultColumns: () => this.query.result?.columns,
			selectColumns: () => this.attributes.cross_filter_columns,
			// A detail table is what other selections filter down to; it only
			// highlights its own row shape.
			peerRule: () => 'exact'
		});

		this.query = new Query(
			() => this.queryConfig,
			init.deps,
			{
				count: true,
				exceedRowLimitBehavior: 'paginate',
				refreshInterval: () => this.attributes.refresh_interval
			},
			init.serialized?.query
		);

		this.rowChunks = new RowChunks<DataPoint>({
			firstRows: () => this.query.result?.rows as DataPoint[] | undefined,
			count: () => this.query.currentCount,
			identity: () => this.query.sql,
			chunkSize: SCROLL_CHUNK_ROWS,
			ready: () => this.query.resultIsCurrent,
			fetch: (offset, options) => this.query.fetchPage(offset, options) as Promise<DataPoint[]>
		});

		$effect(() => {
			const cols = this.query.result?.columns;
			if (cols && cols.length > 0) {
				this._cachedResultColumnNames = cols.map((col) => col.name);
				this._cachedInexactColumnNames = new Set(
					cols.filter((col) => !isExactMatchColumn(col)).map((col) => col.name)
				);
			}
		});
	}

	/** The table's column children as authored, for tableSql (component-sql.ts). */
	readonly childTags: TableChildTag[] = $derived(
		this.children.map((child): TableChildTag => {
			const { hasBlockingError, sqlEnv: env } = child;
			if (child instanceof DimensionModel)
				return { tag: 'dimension', attributes: child.attributes, hasBlockingError, env };
			if (child instanceof MeasureModel)
				return { tag: 'measure', attributes: child.attributes, hasBlockingError, env };
			return { tag: 'pivot', attributes: (child as PivotModel).attributes, hasBlockingError, env };
		})
	);

	readonly sqlProps: TableSqlProps = $derived({ ...this.attributes, childTags: this.childTags });

	readonly sqlState: TableSqlState = $derived.by(() => ({
		order: this.order,
		page: this.infiniteScroll ? 0 : this.page,
		pageSizeOverride: this.infiniteScroll ? SCROLL_CHUNK_ROWS : this.pageSizeOverride,
		stablePages: this.infiniteScroll,
		searchTerm: this.searchTerm,
		serverSidePaginated: this.serverSidePaginated,
		resultColumnNames: this._cachedResultColumnNames
	}));

	readonly sqlInputs = $derived(resolveTableSqlInputs(this.sqlProps, this.sqlEnv));
	readonly resolvedData = $derived(this.sqlInputs.resolvedData);
	readonly metricBase: string | undefined = $derived(this.sqlInputs.metricBase);
	readonly resolvedTitle = $derived(this.resolveText(this.attributes.title));
	readonly resolvedSubtitle = $derived(this.resolveText(this.attributes.subtitle));
	readonly resolvedInfo = $derived(this.resolveText(this.attributes.info));
	readonly resolvedInfo_link = $derived(this.resolveText(this.attributes.info_link));
	readonly resolvedInfo_link_title = $derived(this.resolveText(this.attributes.info_link_title));
	readonly resolvedTotalLabel = $derived(this.resolveText(this.attributes.total_label));
	readonly #clauses = $derived(resolveTableClauses(this.attributes, this.sqlEnv));
	readonly resolvedWhere = $derived(this.#clauses.resolvedWhere);
	readonly resolvedHaving = $derived(this.#clauses.resolvedHaving);
	readonly resolvedQualify = $derived(this.#clauses.resolvedQualify);
	readonly resolvedOrder = $derived(this.#clauses.resolvedOrder);
	readonly resolvedDateRange = $derived(this.#clauses.resolvedDateRange);
	readonly resolvedRowConditionalColors = $derived(this.sqlInputs.resolvedRowConditionalColors);

	#keepStable = stableQueries<SQLQueryConfig>();
	readonly queries = $derived.by(() =>
		this.#keepStable(
			this.hasBlockingError
				? []
				: tableSql.queries(
						withCrossFilterProps(this.sqlProps, this.crossFilter),
						this.sqlEnv,
						this.sqlState
					)
		)
	);
	readonly queryConfig: SQLQueryConfig | undefined = $derived(
		this.queries.find((q) => q.role === 'data')?.config
	);

	async init(): Promise<void> {
		await this.query.init();
	}

	toSerialized(): SerializedTableModel {
		return {
			page: this.page,
			query: this.query.toSerialized()
		};
	}

	readonly resolvedTableExpression: string = $derived(this.sqlInputs.resolvedTableExpression);
	readonly finalTableExpression: string = $derived(this.sqlInputs.finalTableExpression);
	/** True once this model has resolved the name itself, so the shared guard must not redo it. */
	readonly tableExpressionIsSql: boolean = $derived(this.sqlInputs.tableExpressionIsSql);
	readonly allUnifiedColumns: UnifiedColumnDefinition[] = $derived(
		this.sqlInputs.allUnifiedColumns
	);

	readonly dimensions: string[] = $derived.by(() => {
		// dimensions include non-aggregated measures
		return this.allUnifiedColumns
			.filter(
				(col) =>
					col.type === 'dimension' ||
					(col.type === 'measure' && !col.processedColumnExpression?.hasAgg)
			)
			.map((col) => col.columnIdForRendering);
	});

	readonly pivots: string[] = $derived.by(() => {
		return this.allUnifiedColumns
			.filter((col) => col.type === 'pivot')
			.map((col) => col.columnIdForRendering);
	});

	/**
	 * What a row selection is keyed on: the visible dimensions when the table
	 * declares columns, otherwise every column of a plain `SELECT *` table (like a
	 * Power BI table visual, a row filters on all of its fields), minus those
	 * that can't be matched exactly (floats, decimals, sub-millisecond timestamps).
	 */
	readonly crossFilterColumns: CrossFilterSourceColumn[] = $derived.by(() => {
		const dimensions = this.allUnifiedColumns.filter(
			(col) =>
				!col.hide &&
				!col.alias.startsWith('__') &&
				(col.type === 'dimension' ||
					(col.type === 'measure' && !col.processedColumnExpression?.hasAgg))
		);
		if (dimensions.length > 0) {
			return dimensions.map((col) => ({ alias: col.alias, sql: col.sqlWithoutAlias ?? col.alias }));
		}
		if (this.usePivotTableFunction) return [];
		const { dialect } = this.deps.connection;
		return this._cachedResultColumnNames
			.filter((name) => !name.startsWith('__'))
			.map((name) => ({
				alias: name,
				sql: dialect.quoteIdentifierIfNeeded(name),
				inexact: this._cachedInexactColumnNames.has(name)
			}));
	});

	readonly measures: string[] = $derived.by(() => {
		return this.allUnifiedColumns
			.filter((col) => col.type === 'measure' && col.processedColumnExpression?.hasAgg)
			.map((col) => col.columnIdForRendering);
	});

	/**
	 * Hidden measures that should pass through pivoting without being duplicated
	 * per pivot value. These are dimension fragment columns (image, logo, link,
	 * conditional_colors) and row-level columns (__row_conditional_colors).
	 * First non-null value wins when multiple raw rows map to the same pivoted row.
	 */
	readonly passThroughMeasures: string[] = $derived.by(() => {
		const measureFragmentAliases = new Set<string>();
		for (const col of this.allUnifiedColumns) {
			if (col.type === 'measure' && col.fragmentColumnAliases) {
				for (const alias of col.fragmentColumnAliases) {
					measureFragmentAliases.add(alias);
				}
			}
		}
		return this.allUnifiedColumns
			.filter(
				(col) =>
					col.type === 'measure' &&
					col.hide &&
					!measureFragmentAliases.has(col.columnIdForRendering)
			)
			.map((col) => col.columnIdForRendering);
	});

	readonly visibleMeasureNames: string[] = $derived.by(() => {
		return this.allUnifiedColumns
			.filter((col) => col.type === 'measure' && col.processedColumnExpression?.hasAgg && !col.hide)
			.map((col) => col.columnIdForRendering);
	});

	readonly usePivotTableFunction: boolean = $derived.by(() => {
		return this.dimensions.length > 0 || this.pivots.length > 0 || this.measures.length > 0;
	});

	readonly serverSidePaginated: boolean = $derived.by(() => {
		// Non-pivot tables can use client-side pagination if they have < 2000 rows
		if (!this.usePivotTableFunction && !this.query.rowLimitExceeded) {
			return false;
		}
		// Otherwise: non-pivot tables → server-side, tables with children → based on pagination forced
		return !this.usePivotTableFunction || Boolean(this.query.paginationForced);
	});

	readonly needsSubtotals: boolean = $derived.by(() => {
		return (
			this.attributes.subtotals &&
			(this.dimensions.length > 0 || this.pivots.length > 0) &&
			this.visibleMeasureNames.length > 0 &&
			!this.attributes.limit // Disable subtotals when limit is provided
		);
	});

	readonly mostGranularDateDimensionInfo: { expression: string; grain: string } | null =
		$derived.by(() => {
			const dateDimensionsWithGrain = this.allUnifiedColumns
				.filter(
					(col) =>
						(col.type === 'dimension' || col.type === 'pivot') &&
						col.date_grain &&
						col.isTemporalDateGrain
				)
				.map((col) => ({
					expression: col.processedColumnExpression?.sqlWithoutAlias || '',
					grain: col.date_grain!
				}));

			if (dateDimensionsWithGrain.length === 0) {
				return null;
			}

			// Get the most granular grain
			const grains = dateDimensionsWithGrain.map((d) => d.grain);
			const mostGranularGrain = getMostGranularDateGrain(grains);

			// Find the dimension with the most granular grain
			const mostGranularDimension = dateDimensionsWithGrain.find(
				(d) => d.grain === mostGranularGrain
			);

			return mostGranularDimension || dateDimensionsWithGrain[0];
		});

	readonly processedColumnsForQuery: ProcessedColumnExpression[] = $derived.by(() => {
		return (
			this.allUnifiedColumns
				// Exclude sparkline measures – they get data from fragments
				.filter((col) => !(col.type === 'measure' && col.viz === 'sparkline'))
				.map((col) => {
					let expr = col.processedColumnExpression;
					if (!expr) return null;

					// Promote non-aggregated measures to behave like dimensions in SQL (prevents accidental
					// aggregation and feeds the pivot-size lower-bound check).
					if (col.type === 'measure' && !expr.hasAgg) {
						expr = { ...expr, type: 'dimension' } as ProcessedColumnExpression;
					}

					// Use alias for complex dimensions/pivots when subtotals are enabled – these are materialised in the tableExpression
					if (
						this.attributes.subtotals &&
						expr.isComplexExpression &&
						(expr.type === 'dimension' || expr.type === 'pivot')
					) {
						return { ...expr, sqlWithAlias: expr.alias, sqlWithoutAlias: expr.alias };
					}

					return expr;
				})
				.filter((expr): expr is ProcessedColumnExpression => !!expr)
		);
	});

	readonly searchColumns = $derived(
		resolveTableSearchColumns(this.sqlProps, this.allUnifiedColumns, this.sqlState)
	);
}
