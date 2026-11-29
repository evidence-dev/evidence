import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveComparisonFromSelector } from '../../common/parse-comparison-selector';
import { resolveMetric } from '../../../metrics/resolve-metric';
import { buildValueSQLConfig } from './build-value-sql';
import type { schema } from './schema';

export type ValueSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the model reuses them for display. */
export function resolveValueSqlInputs(attributes: ValueSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const data = resolveText(attributes.data);
	const value = resolveColumn(attributes.value);
	const metric = resolveText(attributes.metric);

	// `metric="revenue"` supplies base + aggregate SQL + format; everything else
	// (comparison/where/date_range/filters) flows through the same builder.
	const metricCompiled = resolveMetric(env.metricsCatalog, metric, env.dialect);

	const where = resolveSql(attributes.where);

	// Process entire date_range object - recursively handles all string properties
	const dateRange = attributes.date_range ? resolveText(attributes.date_range) : undefined;

	const comparison = (() => {
		if (!attributes.comparison) return undefined;

		// Process variables in compare_vs (might be a selector reference like "{{comp}}")
		const processedCompareVs = resolveText(attributes.comparison.compare_vs);

		// Build comparison with resolved compare_vs, keeping original types
		const processedComparison = {
			...attributes.comparison,
			compare_vs: processedCompareVs
		};

		// Then resolve selector config if compare_vs contains a JSON config
		return resolveComparisonFromSelector(processedComparison);
	})();

	return { data, value, metric, metricCompiled, where, dateRange, comparison };
}

export const valueSql: ComponentSql<ValueSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const inputs = resolveValueSqlInputs(attributes, env);
		const sqlProps = extractSQLProps(attributes);

		// Metric path: metric supplies base + aggregate expression; everything else
		// flows through the same builder as the raw path.
		const metric = inputs.metricCompiled;
		if (metric?.valueExpression) {
			return [
				{
					role: 'data',
					config: buildValueSQLConfig({
						data: metric.base,
						value: metric.valueExpression,
						where: inputs.where,
						having: sqlProps.having,
						qualify: sqlProps.qualify,
						order: sqlProps.order,
						date_range: inputs.dateRange,
						comparison: inputs.comparison,
						filters: attributes.filters,
						limit: attributes.limit,
						dialect: env.dialect
					})
				}
			];
		}
		// `metric=` set but unresolved → no query (edit-time validation surfaces it).
		if (inputs.metric) return [];

		// Raw path needs both a data source and a value expression; validation
		// enforces this, but guard so the derivation never passes undefined through.
		const data = inputs.data;
		const value = inputs.value;
		if (!data || !value) return [];

		return [
			{
				role: 'data',
				config: buildValueSQLConfig({
					data,
					value,
					where: inputs.where,
					having: sqlProps.having,
					qualify: sqlProps.qualify,
					order: sqlProps.order,
					date_range: inputs.dateRange,
					comparison: inputs.comparison,
					filters: attributes.filters,
					limit: attributes.limit,
					dialect: env.dialect
				})
			}
		];
	}
};
