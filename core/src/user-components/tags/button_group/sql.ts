import type { ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { processColumnExpression } from '../../common/sql-expression-utils';
import type { schema } from './schema';

export type ButtonGroupSqlProps = UserComponentProps<typeof schema>;

/** The attributes button_group and input_tabs build their options query from. */
export type OptionsInputSqlProps = Pick<
	ButtonGroupSqlProps,
	'data' | 'value_column' | 'label_column' | 'where' | 'order' | 'date_range' | 'filters'
>;

/**
 * button_group's and input_tabs' options query (they share it). It doesn't depend on
 * the selection, so there is no state.
 */
export const optionsInputSql: ComponentSql<OptionsInputSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { resolveText, resolveColumn, resolveSql } = env.resolvers;
		const table = resolveText(props.data);
		const valueColumn = resolveColumn(props.value_column);
		const labelColumn = resolveColumn(props.label_column);
		const { where: rawWhere, order: rawOrder } = extractSQLProps(props);
		const where = resolveSql(props.where) ?? rawWhere;
		const order = resolveSql(props.order) ?? rawOrder;
		const resolvedDateRange = (() => {
			if (!props.date_range) return undefined;
			return {
				...props.date_range,
				range: resolveText(props.date_range.range)
			};
		})();

		// Only run query if we have both data and value_column
		if (!table || !valueColumn) {
			return [];
		}

		// Dedup via GROUP BY: inline DISTINCT emits `GROUP BY DISTINCT`, which Cube rejects.
		const valueProcessed = processColumnExpression(
			{ value: `${valueColumn} as value` },
			env.dialect
		);

		const columns = [valueProcessed];

		if (labelColumn) {
			const labelProcessed = processColumnExpression(
				{ value: `${labelColumn} as label` },
				env.dialect
			);
			columns.push(labelProcessed);
		}

		// Build base WHERE clause to filter out nulls
		const baseWhere = `${valueColumn} IS NOT NULL`;

		// Combine with custom where clause if provided
		const combinedWhere = where ? `${baseWhere} AND (${where})` : baseWhere;

		return [
			{
				role: 'options',
				config: {
					tableExpressionName: table ?? '',
					columns: columns,
					filterIds: props.filters,
					where: combinedWhere,
					date_range: resolvedDateRange,
					order: order ?? valueColumn
				}
			}
		];
	}
};

export const buttonGroupSql: ComponentSql<ButtonGroupSqlProps, undefined, SQLQueryConfig> =
	optionsInputSql;
