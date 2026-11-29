import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { buildCandlestickSQLConfig } from './build-candlestick-sql';
import type { schema } from './schema';

export type CandlestickSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveCandlestickSqlInputs(props: CandlestickSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const tableName = resolveText(props.data);
	const x = resolveColumn(props.x);
	const open = resolveColumn(props.open);
	const high = resolveColumn(props.high);
	const low = resolveColumn(props.low);
	const close = resolveColumn(props.close);
	const volume = resolveColumn(props.volume);
	const where = resolveSql(props.where);
	const having = resolveSql(props.having);
	const order = resolveSql(props.order);
	const qualify = resolveSql(props.qualify);
	const dateRange = resolveText(props.date_range);
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	const date_grain = resolveText(props.date_grain);
	return {
		tableName,
		x,
		open,
		high,
		low,
		close,
		volume,
		where,
		having,
		order,
		qualify,
		dateRange,
		tooltip,
		date_grain
	};
}

export const candlestickSql: ComponentSql<CandlestickSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { limit } = extractSQLProps(props);
		const inputs = resolveCandlestickSqlInputs(props, env);
		if (!inputs.tableName) return [];
		return [
			{
				role: 'data',
				config: buildCandlestickSQLConfig({
					data: inputs.tableName,
					x: inputs.x,
					open: inputs.open,
					high: inputs.high,
					low: inputs.low,
					close: inputs.close,
					volume: inputs.volume,
					date_grain: inputs.date_grain,
					filters: props.filters,
					where: inputs.where,
					date_range: inputs.dateRange,
					having: inputs.having,
					qualify: inputs.qualify,
					order: inputs.order,
					limit,
					firstDayOfWeek: env.firstDayOfWeek,
					dialect: env.dialect,
					tooltipFieldColumns: inputs.tooltip.columns
				})
			}
		];
	}
};
