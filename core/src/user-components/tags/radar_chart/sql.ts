import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveMetric, applyMetricDimension } from '../../../metrics/resolve-metric';
import { buildRadarChartSQLConfig } from './build-radar-chart-sql';
import type { schema } from './schema';

export type RadarChartSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveRadarChartSqlInputs(props: RadarChartSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	// `metric="revenue"` supplies base + aggregate SQL + format; the component
	// keeps supplying category/series.
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	const tableName = metricCompiled?.base ?? resolveText(props.data);
	const category = applyMetricDimension(metricCompiled, resolveColumn(props.category));
	const series = applyMetricDimension(metricCompiled, resolveColumn(props.series));
	const value = metricCompiled?.valueExpression ?? resolveColumn(props.value);
	const where = resolveSql(props.where) ?? rawWhere;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	return { metricCompiled, tableName, category, series, value, where, dateRange };
}

export const radarChartSql: ComponentSql<RadarChartSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { having, limit, order, qualify } = extractSQLProps(props);
		const inputs = resolveRadarChartSqlInputs(props, env);
		if (!inputs.tableName || !inputs.value) return [];
		return [
			{
				role: 'data',
				config: buildRadarChartSQLConfig({
					data: inputs.tableName,
					category: inputs.category,
					value: inputs.value,
					series: inputs.series,
					filters: props.filters,
					where: inputs.where,
					date_range: inputs.dateRange,
					having,
					qualify,
					order,
					limit,
					dialect: env.dialect
				})
			}
		];
	}
};
