import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { resolveMetric } from '../../../metrics/resolve-metric';
import { buildCalendarHeatmapSQLConfig } from './build-calendar-heatmap-sql';
import type { schema } from './schema';

export type CalendarHeatmapSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveCalendarHeatmapSqlInputs(
	props: CalendarHeatmapSqlProps,
	env: ComponentSqlEnv
) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	// `metric="revenue"` supplies base + aggregate SQL + format; the component
	// keeps supplying the date column.
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	const tableName = metricCompiled?.base ?? resolveText(props.data);
	const date = resolveColumn(props.date);
	const value = metricCompiled?.valueExpression ?? resolveColumn(props.value);
	const where = resolveSql(props.where) ?? rawWhere;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	return { metricCompiled, tableName, date, value, where, dateRange, tooltip };
}

export const calendarHeatmapSql: ComponentSql<CalendarHeatmapSqlProps, undefined, SQLQueryConfig> =
	{
		queries(props, env) {
			const { having, limit, order, qualify } = extractSQLProps(props);
			const inputs = resolveCalendarHeatmapSqlInputs(props, env);
			if (!inputs.tableName || !inputs.value) return [];
			return [
				{
					role: 'data',
					config: buildCalendarHeatmapSQLConfig({
						data: inputs.tableName,
						date: inputs.date,
						value: inputs.value,
						conditional_colors: props.chart_options?.conditional_colors,
						filters: props.filters ?? [],
						where: inputs.where,
						having,
						qualify,
						order,
						limit,
						date_range: inputs.dateRange,
						dialect: env.dialect,
						tooltipFieldColumns: inputs.tooltip.columns
					})
				}
			];
		}
	};
