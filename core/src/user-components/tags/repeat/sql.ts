import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { FILTER_PENDING, processFilterIds, type SQLQueryConfig } from '../../common/sql-options';
import { WAIT_FOR_ALL_DEFAULTS, awaitsInputDefault } from '../../../Filter.svelte';
import { buildRepeatQueryConfig, resolveRepeatColumnExpression } from './build-repeat-query-config';
import type { schema } from './schema';

export type RepeatSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the component reuses them for display. */
export function resolveRepeatSqlInputs(props: RepeatSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	const data = resolveText(props.data);
	const column = resolveRepeatColumnExpression(props.column, resolveColumn, env.dialect);
	const where = resolveSql(props.where);
	return { data, column, where };
}

export const repeatSql: ComponentSql<RepeatSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { data, column, where } = resolveRepeatSqlInputs(props, env);
		const filters = props.filters ?? [];

		// Repeat folds `filters` into its WHERE itself (env.filterContexts) instead of passing them to Query.
		const filterSql = processFilterIds(filters, env.filterContexts, env.dialect);
		// Only string ids here, which never pend; keep the type narrow for the builder.
		const filterConditions = filterSql === FILTER_PENDING ? undefined : filterSql;

		if (!data || !column || !props.id) {
			return [];
		}

		const config = buildRepeatQueryConfig({
			data,
			column,
			filterConditions,
			where,
			dialect: env.dialect
		});
		const waitingOnInputDefault = awaitsInputDefault(
			filters,
			env.filterContexts,
			WAIT_FOR_ALL_DEFAULTS
		);
		return [
			{
				role: 'data',
				config: waitingOnInputDefault ? { ...config, waitingOnInputDefault } : config
			}
		];
	}
};
