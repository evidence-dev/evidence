import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveTooltipFields, type TooltipField } from '../../common/tooltip-fields';
import { resolveMetric, applyMetricDimension } from '../../../metrics/resolve-metric';
import { buildTreemapSQLConfig } from './build-treemap-sql';
import type { schema } from './schema';

export type TreemapSqlProps = UserComponentProps<typeof schema> & SQLProps;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveTreemapSqlInputs(props: TreemapSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const { where: rawWhere } = extractSQLProps(props);
	// `metric="revenue"` supplies base + aggregate SQL + format; the component
	// keeps supplying category/group. `resolveMetric` returns undefined for the
	// raw path so the fallbacks preserve existing behaviour.
	const resolvedMetric = resolveText(props.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	const tableName = metricCompiled?.base ?? resolveText(props.data);
	const category = applyMetricDimension(metricCompiled, resolveColumn(props.category));
	const group = applyMetricDimension(metricCompiled, resolveColumn(props.group));
	const value = metricCompiled?.valueExpression ?? resolveColumn(props.value);
	const where = resolveSql(props.where) ?? rawWhere;
	// Process entire date_range object - recursively handles date and range properties
	const dateRange = resolveText(props.date_range) ?? props.date_range;
	const tooltip = resolveTooltipFields(
		resolveText(props.tooltip_fields) as TooltipField[] | undefined,
		env.dialect
	);
	return { metricCompiled, tableName, category, group, value, where, dateRange, tooltip };
}

export const treemapSql: ComponentSql<TreemapSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { having, limit, order, qualify } = extractSQLProps(props);
		const inputs = resolveTreemapSqlInputs(props, env);
		// Metric mode makes `data`/`value` optional in the schema — guard so we
		// never build a query with missing pieces. Validation surfaces the fix.
		if (!inputs.tableName || !inputs.value) return [];
		return [
			{
				role: 'data',
				config: buildTreemapSQLConfig({
					data: inputs.tableName,
					category: inputs.category,
					value: inputs.value,
					group: inputs.group,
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
