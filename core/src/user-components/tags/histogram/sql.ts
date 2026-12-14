import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { extractSQLProps, FILTER_PENDING, processFilterIds } from '../../common/sql-options';
import { logger } from '../../../shims/logger';
import { WAIT_FOR_ALL_DEFAULTS, awaitsInputDefault } from '../../../Filter.svelte';
import { buildHistogramSQL } from './build-histogram-sql';
import type { schema } from './schema';

/**
 * Histogram sends a raw SQL string, which Query passes through untouched, so it resolves
 * `filters` and an inline-query `data` itself (env.filterContexts, env.inlineQueries).
 */
export type HistogramSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveHistogramSqlInputs(props: HistogramSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql, resolveNumber } = env.resolvers;
	const tableName = resolveText(props.data);
	const value = resolveColumn(props.value);
	const series = resolveColumn(props.series);
	const where = resolveSql(props.where);
	const binCount = resolveNumber(props.bin_count);
	const binWidth = resolveNumber(props.bin_width);
	return { tableName, value, series, where, binCount, binWidth };
}

export const histogramSql: ComponentSql<HistogramSqlProps, undefined, string> = {
	queries(props, env) {
		// limit doesn't support variables
		const { limit } = extractSQLProps(props);
		const inputs = resolveHistogramSqlInputs(props, env);
		const { inlineQueries, filterContexts } = env;

		// Resolve table name through inline queries if available.
		// During editing, user may temporarily have invalid template syntax (e.g. unbalanced
		// brackets) which causes getInterpolated to throw. Fall back to the raw table name
		// to avoid crashing the page. Per COMPONENT_SYSTEM.md rule 4.
		const resolvedTableName = (() => {
			const tableName = inputs.tableName;
			if (!tableName) return tableName;
			try {
				return inlineQueries?.getInterpolated(tableName, env.dialect) || tableName;
			} catch (error) {
				logger.warn(error, 'Failed to interpolate inline query, using raw table name');
				return tableName;
			}
		})();

		const filterSql = processFilterIds(props.filters, filterContexts, env.dialect);
		// A cross-filter selection whose columns are still resolving: hold the query.
		if (filterSql === FILTER_PENDING) return [];
		if (
			awaitsInputDefault(props.filters, filterContexts, WAIT_FOR_ALL_DEFAULTS) ||
			(inputs.tableName &&
				inlineQueries?.readsInputAwaitingDefault(inputs.tableName, WAIT_FOR_ALL_DEFAULTS))
		) {
			return [];
		}

		return [
			{
				role: 'data',
				config: buildHistogramSQL({
					data: resolvedTableName,
					value: inputs.value,
					series: inputs.series,
					where: inputs.where,
					filterSql,
					bin_count: inputs.binCount,
					bin_width: inputs.binWidth,
					limit,
					dialect: env.dialect
				})
			}
		];
	}
};
