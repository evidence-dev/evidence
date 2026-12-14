import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { FILTER_PENDING, processFilterIds } from '../../common/sql-options';
import { processDateRange } from '../../common/date-options';
import { escapeSqlValue } from '../../../sql-dialect';
import { WAIT_FOR_ALL_DEFAULTS, awaitsInputDefault } from '../../../Filter.svelte';
import { buildDimensionGridQuery } from './build-dimension-grid-sql';
import type { DimensionGridValue } from './DimensionGridFilter.svelte';
import type { schema } from './schema';

/** Raw SQL strings, so filters, inline queries and date ranges (on the clock) resolve here. */
export type DimensionGridSqlProps = UserComponentProps<typeof schema>;

/** The grid's own filter value: the values selected per dimension. */
export type DimensionGridSqlState = DimensionGridValue | undefined;

/** A dimension's selected values (DimensionGridFilter.getDimensionValue). */
export function dimensionSelection(value: DimensionGridSqlState, dimension: string): string[] {
	const selection = value?.[dimension];
	if (!selection) return [];
	return Array.isArray(selection) ? selection : [selection];
}

/** Explicit `dimensions`, else up to 5 string columns of the table. */
export function detectDimensions(
	explicitDimensions: DimensionGridSqlProps['dimensions'],
	table: string | undefined,
	tableColumns: ComponentSqlEnv['tableColumns']
): string[] {
	if (explicitDimensions && Array.isArray(explicitDimensions) && explicitDimensions.length > 0) {
		return explicitDimensions.filter((d): d is string => typeof d === 'string');
	}

	if (!table) return [];
	const columns = tableColumns(table);
	if (!columns) return [];

	// Find string columns (jsType contains 'string')
	return columns
		.filter((col) => col.jsType.toLowerCase().includes('string'))
		.map((col) => col.name)
		.slice(0, 5); // Limit to 5 dimensions by default
}

/** The resolved attributes the queries are built from; the component reuses them for display. */
export function resolveDimensionGridSqlInputs(props: DimensionGridSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveSql } = env.resolvers;
	const { inlineQueries } = env;
	const table = resolveText(props.data);
	const tableExpression = (() => {
		if (!table) return '';
		if (inlineQueries) {
			try {
				return inlineQueries.getInterpolated(table, env.dialect) ?? table;
			} catch {
				return table;
			}
		}
		return table;
	})();
	const metric = resolveSql(props.metric) ?? 'count(*)';
	const limit = props.limit ?? 10;
	const where = resolveSql(props.where);
	const dateRange = (() => {
		if (!props.date_range) return undefined;
		return {
			...props.date_range,
			range: resolveText(props.date_range.range)
		};
	})();
	const dimensions = detectDimensions(props.dimensions, table, env.tableColumns);
	return { table, tableExpression, metric, limit, where, dateRange, dimensions };
}

export const dimensionGridSql: ComponentSql<DimensionGridSqlProps, DimensionGridSqlState, string> =
	{
		initialState: () => undefined,
		queries(props, env, state) {
			const inputs = resolveDimensionGridSqlInputs(props, env);
			const { filterContexts, firstDayOfWeek, now } = env;
			if (!inputs.table || !inputs.tableExpression) return [];
			if (
				awaitsInputDefault(props.filters, filterContexts, WAIT_FOR_ALL_DEFAULTS) ||
				env.inlineQueries?.readsInputAwaitingDefault(inputs.table, WAIT_FOR_ALL_DEFAULTS)
			) {
				return [];
			}

			// Build base WHERE clause (shared across all dimension queries)
			const baseWhereClause = (() => {
				const conditions: string[] = [];

				// Add external filter SQL from filterIds
				const filterSql = processFilterIds(props.filters, filterContexts, env.dialect);
				if (filterSql === FILTER_PENDING) return FILTER_PENDING;
				if (filterSql) conditions.push(`(${filterSql})`);

				// Add user's WHERE clause
				if (inputs.where) conditions.push(`(${inputs.where})`);

				// Add date range filter
				const dateRange = inputs.dateRange;
				if (dateRange && dateRange.range && dateRange.range !== 'all time') {
					const processed = processDateRange(
						dateRange.range,
						dateRange.date,
						now(),
						firstDayOfWeek,
						env.dialect
					);
					if (processed.whereClause) conditions.push(`(${processed.whereClause})`);
				}

				return conditions.length > 0 ? conditions.join(' AND ') : undefined;
			})();
			// A cross-filter selection whose columns are still resolving: hold every dimension query.
			if (baseWhereClause === FILTER_PENDING) return [];

			// Build cross-filter WHERE clause from OTHER dimensions' selections
			function getCrossFilterClause(excludeDimension: string): string | undefined {
				if (!state) return undefined;

				const conditions: string[] = [];

				for (const [dim, values] of Object.entries(state)) {
					// Skip the dimension we're querying for
					if (dim === excludeDimension) continue;
					// Keys come from a URL param, so only detected dimensions may reach the SQL.
					if (!inputs.dimensions.includes(dim)) continue;

					const valuesArray = Array.isArray(values) ? values : [values];
					if (valuesArray.length === 0) continue;

					// Check for null values (represented as empty string or special marker)
					const hasNull = valuesArray.some((v) => v === '' || v === null);
					const nonNullValues = valuesArray.filter((v) => v !== '' && v !== null);

					const parts: string[] = [];
					if (nonNullValues.length > 0) {
						const escaped = nonNullValues
							.map((v) => `'${escapeSqlValue(String(v), env.dialect)}'`)
							.join(', ');
						parts.push(`${dim} IN (${escaped})`);
					}
					if (hasNull) {
						parts.push(`${dim} IS NULL`);
					}

					if (parts.length > 0) {
						conditions.push(`(${parts.join(' OR ')})`);
					}
				}

				return conditions.length > 0 ? conditions.join(' AND ') : undefined;
			}

			return inputs.dimensions.map((dimension) => ({
				role: `dimension:${dimension}`,
				config: buildDimensionGridQuery({
					tableExpression: inputs.tableExpression,
					dimension,
					metric: inputs.metric,
					limit: inputs.limit,
					baseWhereClause,
					crossFilterClause: getCrossFilterClause(dimension),
					selectedValues: dimensionSelection(state, dimension),
					dialect: env.dialect
				})
			}));
		}
	};
