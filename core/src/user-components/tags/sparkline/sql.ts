import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { extractSQLProps, type SQLProps, type SQLQueryConfig } from '../../common/sql-options';
import { processColumnExpression } from '../../common/sql-expression-utils';
import { resolveMetric } from '../../../metrics/resolve-metric';
import type { schema } from './schema';

export type SparklineSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveSparklineSqlInputs(props: SparklineSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);

	// `metric="revenue"` supplies base + aggregate SQL + default x/grain from the
	// view; explicit `data`/`x`/`y` win. Named dimension resolution for `x` is
	// deferred here — sparkline is a scalar-with-time-series, so `x` almost always
	// falls through to the view's time column.
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	// The metric attr is String | Array; sparkline is scalar so it uses the first
	// entry (matching resolveMetric's normalization).
	const firstMetricName = Array.isArray(resolvedMetric)
		? resolvedMetric.find((n): n is string => typeof n === 'string' && n.trim() !== '')?.trim()
		: typeof resolvedMetric === 'string' && resolvedMetric.trim() !== ''
			? resolvedMetric.trim()
			: undefined;
	const catalogMetric = firstMetricName
		? env.metricsCatalog?.getMetric(firstMetricName)
		: undefined;
	// Metric- or view-level date column becomes the default x-axis when none set.
	const metricXColumn = catalogMetric?.metric.date ?? catalogMetric?.view.date;

	// Resolved props (explicit wins; else fall back to metric-derived defaults).
	const tableName = resolveText(props.data) ?? metricCompiled?.base;
	const x = resolveColumn(props.x) ?? metricXColumn;
	const y = resolveColumn(props.y) ?? metricCompiled?.valueExpression;
	const order = resolveSql(props.order) ?? props.order;
	const where = resolveSql(props.where) ?? rawWhere;
	// Metric view's default grain buckets the TIME axis only. If the author points
	// x at a non-time column, defaulting the grain would date-truncate it and emit
	// nonsense — so only inherit when x resolved to the metric's time column.
	const date_grain =
		resolveText(props.date_grain) ??
		props.date_grain ??
		(x !== undefined && x === metricXColumn ? catalogMetric?.view.defaultDateGrain : undefined);
	const resolvedDateRange = resolveText(props.date_range) ?? props.date_range;

	// Process columns using the new system
	const xProcessed = x
		? processColumnExpression(
				{
					value: x,
					dateGrain: date_grain,
					firstDayOfWeek: env.firstDayOfWeek
				},
				env.dialect
			)
		: undefined;
	const yProcessed = y
		? processColumnExpression(
				{
					value: y
				},
				env.dialect
			)
		: undefined;

	return {
		metricCompiled,
		tableName,
		x,
		order,
		where,
		date_grain,
		resolvedDateRange,
		xProcessed,
		yProcessed
	};
}

export const sparklineSql: ComponentSql<SparklineSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { having, limit, qualify } = extractSQLProps(props);
		const inputs = resolveSparklineSqlInputs(props, env);
		const { tableName, xProcessed, yProcessed } = inputs;
		// Metric mode fills these at runtime; raw mode requires them by validation.
		// Guard so the derivation never passes undefined through to the query builder.
		if (!tableName || !xProcessed || !yProcessed) return [];

		return [
			{
				role: 'data',
				config: {
					tableExpressionName: tableName,
					columns: [xProcessed, yProcessed],
					filterIds: props.filters,
					where: inputs.where,
					date_range: inputs.resolvedDateRange,
					having,
					qualify,
					order: inputs.order || xProcessed.alias,
					limit
				}
			}
		];
	}
};
