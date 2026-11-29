import type { ComponentSql, ComponentSqlEnv } from '../../../component-sql';
import type { UserComponentProps } from '../../../types';
import type { SQLProps, SQLQueryConfig } from '../../../common/sql-options';
import { extractSQLProps } from '../../../common/sql-options';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import type { schema } from './schema';

export type AreaLayerSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The variable-resolved attributes the query reads; AreaLayer.svelte hands them to the model. */
export function resolveAreaLayerSqlInputs(
	props: AreaLayerSqlProps,
	env: Pick<ComponentSqlEnv, 'resolvers'>
) {
	const { resolveText, resolveColumn } = env.resolvers;
	return {
		data: resolveText(props.data) ?? props.data,
		area_id: resolveColumn(props.area_id) ?? props.area_id,
		value: resolveColumn(props.value) ?? props.value,
		date_range: resolveText(props.date_range) ?? props.date_range
	};
}

export const areaLayerSql: ComponentSql<AreaLayerSqlProps, undefined, SQLQueryConfig> = {
	queries(rawProps, env) {
		const props = { ...rawProps, ...resolveAreaLayerSqlInputs(rawProps, env) };
		const { where, having, limit, order, qualify } = extractSQLProps(props);

		const areaIdProcessed = processColumnExpression({ value: props.area_id }, env.dialect);
		const valueProcessed = processColumnExpression({ value: props.value }, env.dialect);

		const columns = [areaIdProcessed, valueProcessed];

		if (props.tooltip_fields) {
			for (const field of props.tooltip_fields) {
				const fieldProcessed = processColumnExpression({ value: field }, env.dialect);
				columns.push(fieldProcessed);
			}
		}

		return [
			{
				role: 'data',
				config: {
					tableExpressionName: props.data,
					columns,
					filterIds: props.filters ?? [],
					where,
					having,
					qualify,
					order,
					limit,
					date_range: props.date_range
				}
			}
		];
	}
};
