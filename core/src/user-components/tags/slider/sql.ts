import type { ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { processColumnExpression } from '../../common/sql-expression-utils';
import type { schema } from './schema';

export type SliderSqlProps = UserComponentProps<typeof schema>;

/** Min/max of `value_column` for the slider's bounds; independent of the slider's value. */
export const sliderSql: ComponentSql<SliderSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { resolveText, resolveColumn } = env.resolvers;
		const data = resolveText(props.data);
		const valueColumn = resolveColumn(props.value_column);
		const resolvedDateRange = (() => {
			if (!props.date_range) return undefined;
			return {
				...props.date_range,
				range: resolveText(props.date_range.range)
			};
		})();

		// Only run query if we have both data and value_column
		if (!data || !valueColumn) {
			return [];
		}

		const valueProcessed = processColumnExpression(
			{
				value: valueColumn
			},
			env.dialect
		);

		const minColumn = processColumnExpression(
			{
				value: `MIN(${valueProcessed.sqlWithoutAlias}) AS min_value`,
				type: 'measure'
			},
			env.dialect
		);
		const maxColumn = processColumnExpression(
			{
				value: `MAX(${valueProcessed.sqlWithoutAlias}) AS max_value`,
				type: 'measure'
			},
			env.dialect
		);

		return [
			{
				role: 'range',
				config: {
					tableExpressionName: data,
					columns: [minColumn, maxColumn],
					where: `${valueProcessed.sqlWithoutAlias} IS NOT NULL`,
					date_range: resolvedDateRange
				}
			}
		];
	}
};
