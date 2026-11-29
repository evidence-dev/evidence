import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { resolveMetric, applyMetricDimension } from '../../../metrics/resolve-metric';
import { buildProgressBarsSQLConfig } from './build-progress-bars-sql';
import type { schema } from './schema';

export type ProgressBarsSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the model reuses them for display. */
export function resolveProgressBarsSqlInputs(
	attributes: ProgressBarsSqlProps,
	env: ComponentSqlEnv
) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	// `metric="providers"` resolves the aggregate SQL + base + format from the
	// catalog. progress_bars needs TWO aggregates (numerator/denominator), so
	// the metric supplies the DENOMINATOR (the governed "total") and the
	// author still writes the numerator's specialization on top. Same shared
	// helper as big_value/charts.
	const metric = resolveText(attributes.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, metric, env.dialect);

	const data = resolveText(attributes.data) ?? metricCompiled?.base;
	// Named-dimension resolution in metric mode (`dimension="product"` →
	// `product_line` when the view declares it). Raw columns pass through.
	const dimension = applyMetricDimension(metricCompiled, resolveColumn(attributes.dimension));
	const numerator = resolveColumn(attributes.numerator);
	// In metric mode the denominator defaults to the metric's aggregate SQL —
	// author can still override with an explicit `denominator=`.
	const denominator = resolveColumn(attributes.denominator) ?? metricCompiled?.valueExpression;
	const where = resolveSql(attributes.where);

	return { metric, metricCompiled, data, dimension, numerator, denominator, where };
}

export const progressBarsSql: ComponentSql<ProgressBarsSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const inputs = resolveProgressBarsSqlInputs(attributes, env);
		// Guard the metric-mode fallback surface: if data / denominator / dimension
		// / numerator can't be resolved (bad metric ref, missing attr) don't emit
		// a query with undefined slots — `metricExists` / dataSources have already
		// surfaced the underlying error to the author.
		if (!inputs.data || !inputs.dimension || !inputs.numerator || !inputs.denominator) {
			return [];
		}

		const sqlProps = extractSQLProps(attributes);

		return [
			{
				role: 'data',
				config: buildProgressBarsSQLConfig({
					data: inputs.data,
					dimension: inputs.dimension,
					numerator: inputs.numerator,
					denominator: inputs.denominator,
					filters: attributes.filters || [],
					...sqlProps,
					where: inputs.where,
					dialect: env.dialect
				})
			}
		];
	}
};
