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
import { stableQueries } from '../../component-sql';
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

	page: number = $state(0);

	order: string | undefined = $state();

	pageSizeOverride: number | undefined = $state(undefined);

	searchTerm: string = $state('');

	/**
	 * Cached column names from the first successful query result.
	 * Used as the fallback for search columns on plain tables (no explicit dims/measures)
	 * to avoid a reactive cycle where searchColumns depends on query.result which
	 * depends on queryConfig which depends on searchColumns.
	 */
	private _cachedResultColumnNames: string[] = $state([]);

	constructor(init: UserComponentModelInit<TableModelGenerics>) {
		super(init, {
			validChildClasses: [DimensionModel, MeasureModel, PivotModel]
		});

		this.page = init.serialized?.page ?? 0;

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

		$effect(() => {
			const cols = this.query.result?.columns;
			if (cols && cols.length > 0) {
				this._cachedResultColumnNames = cols.map((col) => col.name);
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
		page: this.page,
		pageSizeOverride: this.pageSizeOverride,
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
	readonly queries = $derived(
		this.#keepStable(
			this.hasBlockingError ? [] : tableSql.queries(this.sqlProps, this.sqlEnv, this.sqlState)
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
