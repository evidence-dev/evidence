import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import type { DateGrain } from '../../common/date-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { buildWaterfallChartSQLConfig } from './build-waterfall-chart-sql';
import type { schema } from './schema';

export type WaterfallChartSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveWaterfallChartSqlInputs(
	props: WaterfallChartSqlProps,
	env: ComponentSqlEnv
) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const {
		where: rawWhere,
		having: rawHaving,
		order: rawOrder,
		qualify: rawQualify
	} = extractSQLProps(props);
	const tableName = resolveText(props.data);
	const x = resolveColumn(props.x);
	const y = resolveColumn(props.y);
	const barType = resolveColumn(props.bar_type);
	const breakdown = resolveColumn(props.breakdown);
	const where = resolveSql(props.where) ?? rawWhere;
	const having = resolveSql(props.having) ?? rawHaving;
	const order = resolveSql(props.order) ?? rawOrder;
	const qualify = resolveSql(props.qualify) ?? rawQualify;
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	const date_grain = resolveText(props.date_grain) as DateGrain | undefined;
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	return {
		tableName,
		x,
		y,
		barType,
		breakdown,
		where,
		having,
		order,
		qualify,
		dateRange,
		date_grain,
		tooltip
	};
}

export const waterfallChartSql: ComponentSql<WaterfallChartSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { limit } = extractSQLProps(props);
		const inputs = resolveWaterfallChartSqlInputs(props, env);
		if (!inputs.tableName) return [];
		return [
			{
				role: 'data',
				config: buildWaterfallChartSQLConfig({
					data: inputs.tableName,
					x: inputs.x,
					y: inputs.y,
					bar_type: inputs.barType,
					breakdown: inputs.breakdown,
					date_grain: inputs.date_grain,
					x_sort: props.x_sort,
					filters: props.filters,
					where: inputs.where,
					having: inputs.having,
					qualify: inputs.qualify,
					order: inputs.order,
					limit,
					date_range: inputs.dateRange,
					firstDayOfWeek: env.firstDayOfWeek,
					dialect: env.dialect,
					tooltipFieldColumns: inputs.tooltip.columns
				})
			}
		];
	}
};
