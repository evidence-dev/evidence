import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveMetric } from '../../../metrics/resolve-metric';
import { buildHeatGridSQLConfig } from './build-heat-grid-sql';
import type { schema } from './schema';

export type HeatGridSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the model reuses them for display. */
export function resolveHeatGridSqlInputs(attributes: HeatGridSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const data = resolveText(attributes.data);
	const dimension = resolveColumn(attributes.dimension);
	const value = resolveColumn(attributes.value);
	const metric = resolveText(attributes.metric);
	const where = resolveSql(attributes.where);

	// `metric="revenue"` supplies base + aggregate SQL + format; dimension +
	// thresholds stay on the component.
	const metricCompiled = resolveMetric(env.metricsCatalog, metric, env.dialect);

	return { data, dimension, value, metric, where, metricCompiled };
}

export const heatGridSql: ComponentSql<HeatGridSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const inputs = resolveHeatGridSqlInputs(attributes, env);
		const sqlProps = extractSQLProps(attributes);
		const metric = inputs.metricCompiled;
		const data = metric?.base ?? inputs.data;
		const value = metric?.valueExpression ?? inputs.value;
		if (!data || !value) return [];

		return [
			{
				role: 'data',
				config: buildHeatGridSQLConfig({
					data,
					dimension: inputs.dimension,
					value,
					filters: attributes.filters || [],
					...sqlProps,
					where: inputs.where,
					dialect: env.dialect
				})
			}
		];
	}
};
