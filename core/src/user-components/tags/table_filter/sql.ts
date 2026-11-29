import type { ComponentQuery, ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { processColumnExpression } from '../../common/sql-expression-utils';
import type { SqlDialect } from '../../../sql-dialect';
import { generateFilterSQL, buildValueQueryOrder } from './filterUtils.svelte';
import {
	createEmptyFilterState,
	type ColumnFilter,
	type ColumnType,
	type FilterState
} from './types';
import type { schema } from './schema';

export type TableFilterSqlProps = UserComponentProps<typeof schema> & {
	minimumRecords?: number | null;
};

/** The open popover; which columns it offers comes from catalog metadata. */
export type TableFilterSqlState = {
	column: { name: string; type: ColumnType } | undefined;
	filterState: FilterState;
	/** The search the value list was last loaded with. */
	search: string;
	/** The search behind "Select all", or null. */
	matchAll: string | null;
};

export const VALUES_LIMIT = 10000;

/** The distinct values (with counts) a string column's picker lists. */
export function tableFilterValuesQuery(args: {
	tableExpressionName: string;
	columnName: string;
	filterState: FilterState;
	minimumRecords: number | null;
	search: string;
	dialect: SqlDialect;
}): SQLQueryConfig {
	const { tableExpressionName, columnName, filterState, minimumRecords, search, dialect } = args;
	let whereClause = `${columnName} IS NOT NULL`;

	// When minimumRecords is set, we need to filter based on other filters
	// Always consider other filters when loading values
	const otherFilters = {
		...filterState,
		filters: filterState.filters.filter((f: ColumnFilter) => f.columnId !== columnName)
	};

	const otherFilterSQL = generateFilterSQL(otherFilters, dialect);

	if (otherFilterSQL) {
		whereClause = `${columnName} IS NOT NULL AND (${otherFilterSQL})`;
	}

	// Add search condition if it exists (like dropdown)
	if (search.trim()) {
		const escapedSearch = dialect.escapeStringLiteral(search.trim());
		whereClause += ` AND ${dialect.caseInsensitiveLike(dialect.castToString(columnName), `%${escapedSearch}%`)}`;
	}

	// Process column expressions like the Dropdown component
	// Dedup via GROUP BY: inline DISTINCT emits `GROUP BY DISTINCT`, which Cube rejects.
	const valueProcessed = processColumnExpression(
		{
			value: `${columnName} as value`
		},
		dialect
	);

	const countProcessed = processColumnExpression(
		{
			value: 'COUNT(*) as count'
		},
		dialect
	);

	return {
		tableExpressionName,
		columns: [valueProcessed, countProcessed],
		where: whereClause,
		order: buildValueQueryOrder(columnName, minimumRecords),
		limit: VALUES_LIMIT
	};
}

/** The bucket heights a numeric column's picker draws above its min/max inputs. */
export function tableFilterHistogramSql(data: string, column: string): string {
	return `
-- make the display height at least 1 for anything that has a height >0
WITH max_data AS (
    SELECT max(${column}) AS max_val
    FROM ${data}
),

buckets AS (
    SELECT 
        floor(${column} / (max_val / 21)) - 1 AS bucket,
        floor(${column} / (max_val / 21)) * (max_val / 21) AS range_min,
		(floor(${column} / (max_val / 21)) + 1) * (max_val / 21) AS range_max,
        count(*) AS height
    FROM 
        ${data},
        max_data
    GROUP BY 
        bucket, range_min, range_max
),

max_height AS (
    SELECT max(height) AS max_height
    FROM buckets
)

SELECT 
    bucket,
    range_min AS lower_bound,
    range_max AS upper_bound,
    height,
    CASE 
        WHEN height = 0 THEN 0
        ELSE GREATEST(10, ROUND((height / max_height) * 100)) 
    END AS display_height
FROM 
    buckets,
    max_height
ORDER BY 
    bucket WITH FILL
	`;
}

export const tableFilterSql: ComponentSql<TableFilterSqlProps, TableFilterSqlState> = {
	initialState: () => ({
		column: undefined,
		filterState: createEmptyFilterState(),
		search: '',
		matchAll: null
	}),
	queries(props, env, state) {
		const { column } = state;
		const data = props.data ?? '';
		if (!column) return [];

		if (column.type === 'number') {
			// NumericValueSelector renders the histogram only when the table has data.
			if (!data) return [];
			return [{ role: 'histogram', config: tableFilterHistogramSql(data, column.name) }];
		}
		if (column.type !== 'string') return [];

		const valuesQuery = (search: string) =>
			tableFilterValuesQuery({
				tableExpressionName: data,
				columnName: column.name,
				filterState: state.filterState,
				minimumRecords: props.minimumRecords ?? null,
				search,
				dialect: env.dialect
			});
		const queries: ComponentQuery[] = [{ role: 'values', config: valuesQuery(state.search) }];
		if (state.matchAll !== null) {
			queries.push({ role: 'match_all', config: valuesQuery(state.matchAll) });
		}
		return queries;
	}
};
