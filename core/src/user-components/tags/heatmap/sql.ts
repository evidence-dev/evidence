import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { resolveMetric, applyMetricDimension } from '../../../metrics/resolve-metric';
import { buildHeatmapSQLConfig } from './build-heatmap-sql';
import type { schema } from './schema';

export type HeatmapSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveHeatmapSqlInputs(props: HeatmapSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	// `metric="revenue"` supplies base + aggregate SQL + format; the component
	// keeps supplying x + y.
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	const tableName = metricCompiled?.base ?? resolveText(props.data);
	const x = applyMetricDimension(metricCompiled, resolveColumn(props.x));
	const y = applyMetricDimension(metricCompiled, resolveColumn(props.y));
	const value = metricCompiled?.valueExpression ?? resolveColumn(props.value);
	const where = resolveSql(props.where) ?? rawWhere;
	const x_date_grain = resolveText(props.x_date_grain) ?? props.x_date_grain;
	const y_date_grain = resolveText(props.y_date_grain) ?? props.y_date_grain;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	return {
		metricCompiled,
		tableName,
		x,
		y,
		value,
		where,
		x_date_grain,
		y_date_grain,
		dateRange,
		tooltip
	};
}

export const heatmapSql: ComponentSql<HeatmapSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { having, limit, order, qualify } = extractSQLProps(props);
		const inputs = resolveHeatmapSqlInputs(props, env);
		if (!inputs.tableName || !inputs.value) return [];
		return [
			{
				role: 'data',
				config: buildHeatmapSQLConfig({
					data: inputs.tableName,
					x: inputs.x,
					y: inputs.y,
					value: inputs.value,
					x_date_grain: inputs.x_date_grain,
					y_date_grain: inputs.y_date_grain,
					filters: props.filters,
					where: inputs.where,
					date_range: inputs.dateRange,
					having,
					qualify,
					order,
					limit,
					firstDayOfWeek: env.firstDayOfWeek,
					dialect: env.dialect,
					tooltipFieldColumns: inputs.tooltip.columns
				})
			}
		];
	}
};
