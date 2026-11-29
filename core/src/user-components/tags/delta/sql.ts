import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveComparisonFromSelector } from '../../common/parse-comparison-selector';
import { resolveMetric } from '../../../metrics/resolve-metric';
import { buildDeltaSQLConfig } from './build-delta-sql';
import type { schema } from './schema';

export type DeltaSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the model reuses them for display. */
export function resolveDeltaSqlInputs(attributes: DeltaSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const data = resolveText(attributes.data);
	const value = resolveColumn(attributes.value);
	const metric = resolveText(attributes.metric);
	const where = resolveSql(attributes.where);

	// `metric="revenue"` supplies base + aggregate SQL + format; everything else
	// (comparison/where/date_range/filters) flows through the same builder.
	const metricCompiled = resolveMetric(env.metricsCatalog, metric, env.dialect);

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

export const deltaSql: ComponentSql<DeltaSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const inputs = resolveDeltaSqlInputs(attributes, env);
		const sqlProps = extractSQLProps(attributes);

		// Metric path: metric supplies base + aggregate expression; everything else
		// flows through the same builder as the raw path.
		const metric = inputs.metricCompiled;
		if (metric?.valueExpression) {
			return [
				{
					role: 'data',
					config: buildDeltaSQLConfig({
						data: metric.base,
						value: metric.valueExpression,
						filters: attributes.filters || [],
						date_range: inputs.dateRange,
						comparison: inputs.comparison,
						...sqlProps,
						where: inputs.where,
						limit: attributes.limit ?? 1,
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
				config: buildDeltaSQLConfig({
					data,
					value,
					filters: attributes.filters || [],
					date_range: inputs.dateRange,
					comparison: inputs.comparison,
					...sqlProps,
					where: inputs.where,
					limit: attributes.limit ?? 1,
					dialect: env.dialect
				})
			}
		];
	}
};
