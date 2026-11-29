import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { resolveMetric, applyMetricDimension } from '../../../metrics/resolve-metric';
import { buildFunnelChartSQLConfig } from './build-funnel-chart-sql';
import type { schema } from './schema';

export type FunnelChartSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveFunnelChartSqlInputs(props: FunnelChartSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	// `metric="revenue"` supplies base + aggregate SQL + format; category flows
	// through unchanged (there's no view-level default stage dimension in v1).
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	const tableName = resolveText(props.data) ?? metricCompiled?.base ?? '';
	const category = applyMetricDimension(metricCompiled, resolveColumn(props.category));
	const value = resolveColumn(props.value) ?? metricCompiled?.valueExpression ?? '';
	const where = resolveSql(props.where) ?? rawWhere;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	return { metricCompiled, tableName, category, value, where, dateRange, tooltip };
}

export const funnelChartSql: ComponentSql<FunnelChartSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { having, limit, order, qualify } = extractSQLProps(props);
		const inputs = resolveFunnelChartSqlInputs(props, env);
		if (!inputs.tableName) return [];
		return [
			{
				role: 'data',
				config: buildFunnelChartSQLConfig({
					data: inputs.tableName,
					category: inputs.category,
					value: inputs.value,
					filters: props.filters,
					where: inputs.where,
					date_range: inputs.dateRange,
					having,
					qualify,
					order,
					limit,
					dialect: env.dialect,
					tooltipFieldColumns: inputs.tooltip.columns
				})
			}
		];
	}
};
