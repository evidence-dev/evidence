import type { ComponentQuery, ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { FILTER_PENDING, processFilterIds, type SQLQueryConfig } from '../../common/sql-options';
import { processColumnExpression } from '../../common/sql-expression-utils';
import { escapeSqlValue } from '../../../sql-dialect';
import { awaitsInputDefault } from '../../../Filter.svelte';
import type { schema } from './schema';

export type DropdownSqlProps = UserComponentProps<typeof schema>;

export type DropdownSqlState = {
	/** The current selection (the filter's value, as an array). */
	selected: string[];
	/** The search box text; filters the options server-side. */
	search: string;
	/** This input's creation order: its options wait on earlier inputs still choosing a default. */
	waitBefore?: number;
};

/** The filter value `initial_value` seeds, before any URL value or `select_first`. */
export function dropdownInitialValue(attributes: {
	initial_value?: unknown;
	multiple?: unknown;
}): string | string[] | undefined {
	const rawInitial = attributes.initial_value;
	if (attributes.multiple) {
		if (Array.isArray(rawInitial)) {
			return rawInitial.filter((x) => typeof x === 'string' || typeof x === 'number').map(String);
		} else if (rawInitial != null) {
			return [String(rawInitial)];
		} else {
			return undefined;
		}
	} else {
		if (Array.isArray(rawInitial) && rawInitial.length > 0) {
			return String(rawInitial[0]);
		} else if (rawInitial != null && !Array.isArray(rawInitial)) {
			return String(rawInitial);
		} else {
			return undefined;
		}
	}
}

export const dropdownSql: ComponentSql<DropdownSqlProps, DropdownSqlState, SQLQueryConfig> = {
	initialState(props) {
		const value = dropdownInitialValue(props);
		return {
			selected: !value ? [] : Array.isArray(value) ? value : [value],
			search: ''
		};
	},

	queries(props, env, state) {
		const { resolveText, resolveColumn, resolveSql } = env.resolvers;
		const dialect = env.dialect;
		const table = resolveText(props.data);
		const valueColumn = resolveColumn(props.value_column);
		const labelColumn = resolveColumn(props.label_column);
		const order = resolveSql(props.order) ?? props.order;
		const where = resolveSql(props.where) ?? props.where;
		const resolvedDateRange = (() => {
			if (!props.date_range) return undefined;
			return {
				...props.date_range,
				range: resolveText(props.date_range.range)
			};
		})();
		const { selected: selectedValues, search } = state;

		const baseQueryParts = (() => {
			if (!table || !valueColumn) {
				return;
			}

			const valueProcessed = processColumnExpression(
				{
					value: `${valueColumn} as value`
				},
				dialect
			);

			const columns = [valueProcessed];

			if (labelColumn) {
				const labelProcessed = processColumnExpression(
					{
						value: `${labelColumn} as label`
					},
					dialect
				);
				columns.push(labelProcessed);
			}

			// Other inputs' `filters=[…]` predicates render into this WHERE from
			// env.filterContexts, outside the variable resolvers.
			const filterIdsSql = processFilterIds(props.filters, env.filterContexts, dialect);
			// Only string ids here, which never pend; keep the type narrow for the clause below.
			const filterSql = filterIdsSql === FILTER_PENDING ? undefined : filterIdsSql;

			// Build the WHERE clause
			let whereClause = `${valueColumn} IS NOT NULL`;

			// Add filter SQL if it exists
			if (filterSql) {
				whereClause += ` AND (${filterSql})`;
			}

			// Add custom where clause if it exists
			if (where) {
				whereClause += ` AND (${where})`;
			}

			return { columns, whereClause };
		})();

		if (!baseQueryParts || !valueColumn) return [];

		const waitBefore = state.waitBefore;
		const waitingOnInputDefault =
			waitBefore !== undefined &&
			(awaitsInputDefault(props.filters, env.filterContexts, waitBefore) ||
				(!!table && !!env.inlineQueries?.readsInputAwaitingDefault(table, waitBefore)));
		const hold = waitingOnInputDefault ? { waitingOnInputDefault } : {};

		// Search is done server-side for scalability
		let whereClause = baseQueryParts.whereClause;

		if (search !== '') {
			const escapedSearch = escapeSqlValue(search, dialect);
			// Search both value and label columns if label_column is specified
			let searchCondition: string;
			if (labelColumn) {
				searchCondition = `(${dialect.caseInsensitiveLike(dialect.castToString(valueColumn), `%${escapedSearch}%`)} OR ${dialect.caseInsensitiveLike(dialect.castToString(labelColumn), `%${escapedSearch}%`)})`;
			} else {
				searchCondition = dialect.caseInsensitiveLike(
					dialect.castToString(valueColumn),
					`%${escapedSearch}%`
				);
			}

			whereClause += ` AND ${searchCondition}`;
		}

		// Dedup via GROUP BY: inline DISTINCT emits `GROUP BY DISTINCT` (Cube rejects it), and
		// SELECT DISTINCT would broaden dedup whenever `order` references a column outside value/label.
		const queries: ComponentQuery<SQLQueryConfig>[] = [
			{
				role: 'options',
				config: {
					tableExpressionName: table ?? '',
					columns: baseQueryParts.columns,
					where: whereClause,
					date_range: resolvedDateRange,
					order: order ?? valueColumn,
					limit: 10000,
					ignoreInputDefaults: true,
					...hold
				}
			}
		];

		// Selected values can sit outside the main query's row limit (or the current
		// search term), so they're fetched separately with the same filters. This keeps
		// out-of-limit selections valid and displayable, while genuinely-stale values
		// (e.g. removed by a cascading filter) still come back empty and get cleared.
		if (selectedValues.length > 0) {
			const escapedValues = selectedValues
				.map((v) => `'${escapeSqlValue(String(v), dialect)}'`)
				.join(',');

			queries.push({
				role: 'selected',
				config: {
					tableExpressionName: table ?? '',
					columns: baseQueryParts.columns,
					where: `${baseQueryParts.whereClause} AND ${valueColumn} IN (${escapedValues})`,
					date_range: resolvedDateRange,
					order: order ?? valueColumn,
					limit: 10000,
					ignoreInputDefaults: true,
					...hold
				}
			});
		}

		return queries;
	}
};
