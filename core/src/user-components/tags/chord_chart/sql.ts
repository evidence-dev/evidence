import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { resolveMetric, applyMetricDimension } from '../../../metrics/resolve-metric';
import { buildChordChartSQLConfig } from './build-chord-chart-sql';
import type { schema } from './schema';

export type ChordChartSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveChordChartSqlInputs(props: ChordChartSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	// `metric="revenue"` supplies base + aggregate SQL + format; component keeps
	// supplying source/target.
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	const tableName = metricCompiled?.base ?? resolveText(props.data);
	const source = applyMetricDimension(metricCompiled, resolveColumn(props.source));
	const target = applyMetricDimension(metricCompiled, resolveColumn(props.target));
	const value = metricCompiled?.valueExpression ?? resolveColumn(props.value);
	const where = resolveSql(props.where) ?? rawWhere;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	return { metricCompiled, tableName, source, target, value, where, dateRange, tooltip };
}

export const chordChartSql: ComponentSql<ChordChartSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { having, limit, order, qualify } = extractSQLProps(props);
		const inputs = resolveChordChartSqlInputs(props, env);
		if (!inputs.tableName || !inputs.value) return [];
		return [
			{
				role: 'data',
				config: buildChordChartSQLConfig({
					data: inputs.tableName,
					source: inputs.source,
					target: inputs.target,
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
