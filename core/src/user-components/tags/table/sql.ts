import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { UnifiedColumnDefinition } from './unified-column-definition.types';
import { processColumnExpression } from '../../common/sql-expression-utils';
import {
	quoteUntrustedIdentifierPath,
	resolveTableExpressionName,
	type SQLQueryConfig
} from '../../common/sql-options';
import { getMostGranularDateGrain } from './table-comparisons';
import { buildTableSQLConfig } from './build-table-sql';
import { processDateRange } from '../../common/date-options';
import { logger } from '../../../shims/logger';
import { dimensionColumns, type DimensionAttributes } from './dimension/columns';
import { measureColumns, measureMetric, type MeasureAttributes } from './measure/columns';
import { pivotColumn, type PivotAttributes } from './pivot/columns';
import type { schema } from './schema';

/**
 * A `{% dimension %}` / `{% measure %}` / `{% pivot %}` child of the table, as authored.
 * `hasBlockingError` mirrors the child model's validation gate: such a child adds no
 * columns (a blocked measure still lends its metric's base as the table's FROM).
 */
export type TableChildTag = (
	| { tag: 'dimension'; attributes: DimensionAttributes }
	| { tag: 'measure'; attributes: MeasureAttributes }
	| { tag: 'pivot'; attributes: PivotAttributes }
) & {
	hasBlockingError?: boolean;
	/**
	 * The env the child resolves under, when it isn't the table's. At runtime each child
	 * model is routed to the page's default connection (it has no `data=`), so a table
	 * whose `data=` names another connection builds its children in a different dialect.
	 */
	env?: ComponentSqlEnv;
};

/** The table's attributes plus its column children, in source order. */
export type TableSqlProps = UserComponentProps<typeof schema> & {
	childTags?: readonly TableChildTag[];
};

export type TableSqlState = {
	/** Header-click sort, which overrides `order`. */
	order: string | undefined;
	page: number;
	pageSizeOverride: number | undefined;
	/** Pages are shown together (infinite scroll), so their order must be fully decided. */
	stablePages: boolean;
	searchTerm: string;
	/**
	 * Fed back from the table's own query result: whether rows are paged on the
	 * server (row limit exceeded / pagination forced). Decides the OFFSET.
	 */
	serverSidePaginated: boolean;
	/**
	 * Fed back from the table's first successful result: its column names, which
	 * a plain table (no explicit columns) searches across.
	 */
	resultColumnNames: string[];
};

/** The table's SQL clauses with variables resolved. */
export function resolveTableClauses(props: TableSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveSql } = env.resolvers;
	const resolvedWhere = resolveSql(props.where);
	const resolvedHaving = resolveSql(props.having);
	const resolvedQualify = resolveSql(props.qualify);
	const resolvedOrder = resolveSql(props.order);

	const resolvedDateRange = (() => {
		if (!props.date_range) return undefined;
		// Process entire date_range object - recursively handles all string properties
		return resolveText(props.date_range);
	})();
	return { resolvedWhere, resolvedHaving, resolvedQualify, resolvedOrder, resolvedDateRange };
}

/** The resolved inputs the query is built from; the model reuses them for rendering. */
export function resolveTableSqlInputs(props: TableSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const resolvedData = resolveText(props.data);

	// A `{% measure metric="revenue" /%}` child implies its metric view's base
	// table. When the table has no explicit `data`, use that base so a metric-only
	// table needs no `data=`. (All metric measures must share one base — v1.)
	const metricBase = ((): string | undefined => {
		for (const child of props.childTags ?? []) {
			if (child.tag !== 'measure') continue;
			const base = measureMetric(child.attributes, child.env ?? env).metricCompiled?.base;
			if (base) return base;
		}
		return undefined;
	})();
	const { resolvedWhere, resolvedHaving, resolvedQualify, resolvedOrder, resolvedDateRange } =
		resolveTableClauses(props, env);

	const resolvedRowConditionalColors = resolveColumn(props.row_conditional_colors);

	const allUnifiedColumns = ((): UnifiedColumnDefinition[] => {
		const columns: UnifiedColumnDefinition[] = [];

		const dimensionsProp = props.dimensions.filter((x): x is string => typeof x === 'string');
		const measuresProp = props.measures.filter((x): x is string => typeof x === 'string');
		const pivotsProp = props.pivots.filter((x): x is string => typeof x === 'string');

		// Add columns from props (dimensions, measures, pivots)
		if (dimensionsProp.length > 0) {
			dimensionsProp.forEach((dim) => {
				// Type guard: ensure we have a string
				if (typeof dim !== 'string') return;

				const processed = processColumnExpression(
					{
						value: dim,
						type: 'dimension',
						firstDayOfWeek: env.firstDayOfWeek
					},
					env.dialect
				);

				columns.push({
					type: 'dimension',
					processedColumnExpression: processed,
					sqlWithAlias: processed.sqlWithAlias,
					alias: processed.alias,
					columnIdForRendering: processed.alias, // For prop-based dimensions, always use alias
					sqlWithoutAlias: processed.sqlWithoutAlias,
					isComplexExpression: processed.isComplexExpression
				});
			});
		}

		if (measuresProp.length > 0) {
			measuresProp.forEach((measure) => {
				// Type guard: ensure we have a string
				if (typeof measure !== 'string') return;

				const processed = processColumnExpression(
					{
						value: measure,
						type: 'measure',
						firstDayOfWeek: env.firstDayOfWeek
					},
					env.dialect
				);

				columns.push({
					type: 'measure',
					processedColumnExpression: processed,
					sqlWithAlias: processed.sqlWithAlias,
					alias: processed.alias,
					columnIdForRendering: processed.alias, // For prop-based measures, always use alias
					sqlWithoutAlias: processed.sqlWithoutAlias,
					hasAgg: processed.hasAgg,
					align: 'right'
				});
			});
		}

		if (pivotsProp.length > 0) {
			pivotsProp.forEach((pivot) => {
				// Type guard: ensure we have a string
				if (typeof pivot !== 'string') return;
				const processed = processColumnExpression(
					{
						value: pivot,
						type: 'pivot',
						firstDayOfWeek: env.firstDayOfWeek
					},
					env.dialect
				);

				columns.push({
					type: 'pivot',
					processedColumnExpression: processed,
					sqlWithAlias: processed.sqlWithAlias,
					alias: processed.alias,
					columnIdForRendering: processed.alias, // For prop-based pivots, always use alias
					sqlWithoutAlias: processed.sqlWithoutAlias,
					isComplexExpression: processed.isComplexExpression
				});
			});
		}

		const childColumns = (props.childTags ?? [])
			.flatMap((child) => {
				// A child with blocking validation errors adds no columns (its model's gate).
				if (child.hasBlockingError) return [];
				if (child.tag === 'dimension') return dimensionColumns(child.attributes, child.env ?? env);
				else if (child.tag === 'measure')
					return measureColumns(child.attributes, child.env ?? env, props);
				else if (child.tag === 'pivot') return [pivotColumn(child.attributes, child.env ?? env)];
				else return [];
			})
			.filter((x): x is Exclude<typeof x, undefined> => x !== undefined);

		// Add hidden dimensions needed for benchmark comparisons
		// Extract all unique benchmark groups + grain from all measures
		const benchmarkDimensionsNeeded = new Set<string>();
		for (const col of childColumns) {
			if (col.comparison && col.comparison.compare_vs === 'benchmark' && col.comparison.benchmark) {
				// Add benchmark within dimensions
				if (col.comparison.benchmark.within) {
					for (const dim of col.comparison.benchmark.within) {
						benchmarkDimensionsNeeded.add(dim);
					}
				}
				// Add benchmark subject
				if (col.comparison.benchmark.subject) {
					benchmarkDimensionsNeeded.add(col.comparison.benchmark.subject);
				}
			}
		}

		// Check which benchmark dimensions are not already in the table
		const existingDimensionAliases = new Set([
			...columns.map((col) => col.alias),
			...childColumns.map((col) => col.alias)
		]);

		for (const benchmarkDim of benchmarkDimensionsNeeded) {
			if (!existingDimensionAliases.has(benchmarkDim)) {
				// Add this dimension as a hidden MEASURE (not dimension) to avoid GROUPING SETS participation
				// Following the same pattern as image/link hidden columns
				const hiddenAlias = `__benchmark_${benchmarkDim}`;
				const { dialect } = env;

				columns.push({
					type: 'measure',
					processedColumnExpression: {
						sqlWithAlias: `${dialect.anyValue(benchmarkDim)} AS ${hiddenAlias}`,
						sqlWithoutAlias: dialect.anyValue(benchmarkDim),
						sqlWithoutDateFiltersOrAlias: dialect.anyValue(benchmarkDim),
						alias: hiddenAlias,
						displayAlias: hiddenAlias,
						type: 'measure',
						isComplexExpression: false,
						hasAgg: true,
						isTemporalDateGrain: false,
						hasDateGrain: false,
						hasDateRange: false,
						isTableComparison: false,
						isTableSparkline: false
					},
					sqlWithAlias: `${dialect.anyValue(benchmarkDim)} AS ${hiddenAlias}`,
					alias: hiddenAlias,
					columnIdForRendering: hiddenAlias,
					sqlWithoutAlias: dialect.anyValue(benchmarkDim),
					isComplexExpression: false,
					hide: true, // Hide from display
					align: 'left'
				});
			}
		}

		// Add hidden column for row_conditional_colors when there are explicit columns.
		// For self-closing tables (SELECT * mode), the expression is materialized
		// in finalTableExpression instead to avoid triggering the pivot path.
		const hasVisibleColumns = columns.some((c) => !c.hide) || childColumns.length > 0;
		if (resolvedRowConditionalColors && hasVisibleColumns) {
			const rowColorProcessed = processColumnExpression(
				{
					value: resolvedRowConditionalColors,
					type: 'measure',
					firstDayOfWeek: env.firstDayOfWeek
				},
				env.dialect
			);

			const sqlExpression = rowColorProcessed.hasAgg
				? `${rowColorProcessed.sqlWithoutAlias} AS __row_conditional_colors`
				: `${env.dialect.anyValue(rowColorProcessed.sqlWithoutAlias)} AS __row_conditional_colors`;

			const finalProcessed = processColumnExpression(
				{
					value: sqlExpression,
					type: 'measure',
					firstDayOfWeek: env.firstDayOfWeek
				},
				env.dialect
			);

			columns.push({
				type: 'measure',
				processedColumnExpression: finalProcessed,
				sqlWithAlias: finalProcessed.sqlWithAlias,
				alias: finalProcessed.alias,
				columnIdForRendering: finalProcessed.alias,
				sqlWithoutAlias: finalProcessed.sqlWithoutAlias,
				isComplexExpression: finalProcessed.isComplexExpression,
				hide: true,
				align: 'right'
			});
		}

		for (const definition of childColumns) {
			// Calculate most granular date grain from all columns collected so far
			const dateDimensionsWithGrain = columns
				.concat(childColumns) // Include both prop columns and child columns
				.filter(
					(col) =>
						(col.type === 'dimension' || col.type === 'pivot') &&
						col.date_grain &&
						col.isTemporalDateGrain
				)
				.map((col) => col.date_grain);

			const mostGranularGrain = getMostGranularDateGrain(dateDimensionsWithGrain);

			// Enhance comparison metadata if needed
			if (
				definition.comparison &&
				(definition.comparison.compare_vs === 'prior year' ||
					definition.comparison.compare_vs === 'prior period') &&
				!definition.comparison.dateGrain
			) {
				// Parse date range period info
				const effectiveDateRange = definition.comparison.date_range ?? resolvedDateRange;
				const anchorDate = env.anchorDate;
				const processed = effectiveDateRange?.range
					? processDateRange(
							effectiveDateRange.range,
							undefined,
							anchorDate,
							env.firstDayOfWeek,
							env.dialect
						)
					: null;
				const parsedPeriod = processed
					? {
							type: processed.type,
							periodGrain: processed.periodGrain,
							periodCount: processed.periodCount,
							isToDate: processed.isToDate
						}
					: null;

				columns.push({
					...definition,
					comparison: {
						...definition.comparison,
						dateGrain: mostGranularGrain,
						// Add periodCount for proper title formatting (lightweight period parsing only)
						periodCount: mostGranularGrain ? 1 : (parsedPeriod?.periodCount ?? 1),
						rangePeriodCount: parsedPeriod?.periodCount ?? 1,
						rangePeriodGrain: parsedPeriod?.periodGrain
					}
				});
			} else {
				columns.push({
					...definition
				});
			}
		}

		return columns;
	})();

	const resolvedTableExpression = ((): string => {
		// Use resolvedData (variable-interpolated), falling back to a metric
		// measure's base when the table has no explicit `data`.
		const dataValue = resolvedData || metricBase;
		if (!dataValue) return '';

		// Try to interpolate inline queries, but handle errors gracefully during editing.
		// A name that is not an inline query is quoted here, because the wrappers below
		// embed this in raw SQL that generateSQLQuery then passes through untouched.
		const dialect = env.dialect;
		try {
			return resolveTableExpressionName(
				dataValue,
				env.inlineQueries,
				dialect,
				env.metricsCatalog?.isBaseSqlExpression(dataValue, dialect) === true
			);
		} catch (error) {
			// During editing, user may temporarily have invalid syntax (e.g., unbalanced brackets)
			// Return the raw data attribute to avoid crashing the page
			logger.warn(error, 'Failed to interpolate inline query, using raw data attribute');
			return quoteUntrustedIdentifierPath(dataValue, dialect);
		}
	})();

	// Pass the raw data name (not the pre-interpolated SQL) as the table expression
	// for queryConfig. This ensures generateSQLQuery calls getInterpolated() with
	// the raw name inside the Query's source getters, creating a direct reactive
	// dependency on filter values — matching how FunnelChart and other components work.
	// For subtotals with complex expressions, we wrap the raw name so that
	// generateSQLQuery resolves the inner name during query generation.
	const finalTableExpression = ((): string => {
		// Fall back to a metric measure's base when the table has no explicit `data`.
		const dataValue = resolvedData || metricBase;
		if (!dataValue) return '';

		let base = dataValue;

		// Handle subtotals complex expressions (existing logic)
		if (props.subtotals) {
			const complexExpressions = allUnifiedColumns
				.filter(
					(col) => (col.type === 'dimension' || col.type === 'pivot') && col.isComplexExpression
				)
				.map((col) => col.sqlWithAlias);

			if (complexExpressions.length > 0) {
				// Wrap the resolved (interpolated) expression for subtotals — this case
				// requires the full SQL for the subquery wrapper
				base = `(SELECT *, ${complexExpressions.join(', ')} FROM ${resolvedTableExpression})`;
			}
		}

		// For self-closing tables (SELECT * mode), materialize row_conditional_colors
		// in a subquery so the outer SELECT * picks it up automatically.
		// Only works for non-aggregate expressions — self-closing tables have no
		// GROUP BY, so aggregate functions like sum() would produce a SQL error.
		const hasRowColorInColumns = allUnifiedColumns.some(
			(c) => c.alias === '__row_conditional_colors'
		);
		if (resolvedRowConditionalColors && !hasRowColorInColumns) {
			const resolvedBase = base === dataValue ? resolvedTableExpression : base;
			const processed = processColumnExpression(
				{
					value: resolvedRowConditionalColors,
					type: 'measure',
					firstDayOfWeek: env.firstDayOfWeek
				},
				env.dialect
			);
			if (!processed.hasAgg) {
				base = `(SELECT *, ${processed.sqlWithoutAlias} AS ${env.dialect.quoteAlias('__row_conditional_colors')} FROM ${resolvedBase})`;
			}
		}

		return base;
	})();

	/** True once this model has resolved the name itself, so the shared guard must not redo it. */
	const tableExpressionIsSql = finalTableExpression !== resolvedData;

	return {
		resolvedData,
		metricBase,
		resolvedWhere,
		resolvedHaving,
		resolvedQualify,
		resolvedOrder,
		resolvedDateRange,
		resolvedRowConditionalColors,
		allUnifiedColumns,
		resolvedTableExpression,
		finalTableExpression,
		tableExpressionIsSql
	};
}

/** The columns a search term matches against. */
export function resolveTableSearchColumns(
	props: TableSqlProps,
	allUnifiedColumns: UnifiedColumnDefinition[],
	state: TableSqlState
): string[] {
	// Efficiently compute search columns - early exit when search is disabled
	if (!props.search) {
		return [];
	}

	if (!state.searchTerm.trim()) {
		return [];
	}

	// Use the SQL alias (not columnIdForRendering) so that search references
	// columns that exist in the main query SELECT, not fragment-only columns
	// like comparison display types (e.g. sum_total_sales_pct).
	// Exclude sparkline measures (only in fragment CTEs) and hidden columns.
	const searchableMeasures = allUnifiedColumns
		.filter(
			(col) =>
				col.type === 'measure' &&
				col.processedColumnExpression?.hasAgg &&
				col.viz !== 'sparkline' &&
				!col.hide
		)
		.map((col) => col.alias);

	const dimensionAliases = allUnifiedColumns
		.filter((col) => col.type === 'dimension' && !col.hide)
		.map((col) => col.alias);

	const pivotAliases = allUnifiedColumns
		.filter((col) => col.type === 'pivot' && !col.hide)
		.map((col) => col.alias);

	let searchableColumns = [...dimensionAliases, ...pivotAliases, ...searchableMeasures].filter(
		Boolean
	);

	// For plain tables (no explicit columns), use cached column names from
	// the first successful query result. This avoids a reactive cycle where
	// searchColumns → queryConfig → query → query.result → searchColumns.
	if (searchableColumns.length === 0) {
		searchableColumns = state.resultColumnNames;
	}

	return searchableColumns;
}

export const tableSql: ComponentSql<TableSqlProps, TableSqlState, SQLQueryConfig> = {
	queries(props, env, state) {
		const inputs = resolveTableSqlInputs(props, env);
		return [
			{
				role: 'data',
				config: buildTableSQLConfig({
					data: inputs.finalTableExpression,
					dataIsSql: inputs.tableExpressionIsSql,
					unifiedColumns: inputs.allUnifiedColumns,
					where: inputs.resolvedWhere,
					having: inputs.resolvedHaving,
					qualify: inputs.resolvedQualify,
					order: state.order ?? inputs.resolvedOrder,
					date_range: inputs.resolvedDateRange,
					filters: props.filters,
					limit: props.limit,
					page_size: state.pageSizeOverride ?? props.page_size,
					offset: state.serverSidePaginated
						? state.page * (state.pageSizeOverride ?? props.page_size)
						: undefined,
					stablePages: state.stablePages,
					subtotals: props.subtotals,
					search:
						props.search &&
						state.searchTerm.trim() &&
						resolveTableSearchColumns(props, inputs.allUnifiedColumns, state).length > 0
							? {
									term: state.searchTerm.trim(),
									columns: resolveTableSearchColumns(props, inputs.allUnifiedColumns, state)
								}
							: undefined,
					dialect: env.dialect
				})
			}
		];
	},
	initialState: () => ({
		order: undefined,
		page: 0,
		pageSizeOverride: undefined,
		stablePages: false,
		searchTerm: '',
		serverSidePaginated: false,
		resultColumnNames: []
	})
};
