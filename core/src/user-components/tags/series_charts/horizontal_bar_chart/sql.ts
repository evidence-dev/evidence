import type { ComponentSql, ComponentSqlEnv } from '../../../component-sql';
import type { UserComponentProps } from '../../../types';
import type { SQLQueryConfig } from '../../../common/sql-options';
import { extractSQLProps } from '../../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../../common/tooltip-fields';
import { buildHorizontalBarChartSQLConfig } from './build-horizontal-bar-chart-sql';
import type { schema } from './schema';

export type HorizontalBarChartSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveHorizontalBarChartSqlInputs(
	props: HorizontalBarChartSqlProps,
	env: ComponentSqlEnv
) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	const where = resolveSql(rawWhere);
	const date_grain = resolveText(props.date_grain) ?? props.date_grain;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range);
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	const x = resolveColumn(props.x);
	const y = resolveColumn(props.y);
	const series = resolveColumn(props.series);
	return { where, date_grain, dateRange, tooltip, x, y, series };
}

export const horizontalBarChartSql: ComponentSql<
	HorizontalBarChartSqlProps,
	undefined,
	SQLQueryConfig
> = {
	queries(props, env) {
		const { having, limit, order, qualify } = extractSQLProps(props);
		const inputs = resolveHorizontalBarChartSqlInputs(props, env);
		if (!inputs.x || !inputs.y) return [];
		// combo_chart's `data` is optional in metric-driven combo_chart, but
		// horizontal_bar_chart still requires it (no metric mode wired here yet).
		if (!props.data) return [];
		return [
			{
				role: 'data',
				config: buildHorizontalBarChartSQLConfig({
					data: props.data,
					x: inputs.x,
					y: inputs.y,
					series: inputs.series,
					date_grain: inputs.date_grain,
					filters: props.filters,
					where: inputs.where,
					date_range: inputs.dateRange,
					having,
					qualify,
					order,
					y_sort: props.y_sort,
					limit,
					firstDayOfWeek: env.firstDayOfWeek,
					dialect: env.dialect,
					tooltipFieldColumns: inputs.tooltip.columns
				})
			}
		];
	}
};
