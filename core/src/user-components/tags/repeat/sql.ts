import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { processFilterIds, type SQLQueryConfig } from '../../common/sql-options';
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
		const filterConditions = processFilterIds(filters, env.filterContexts, env.dialect);

		if (!data || !column || !props.id) {
			return [];
		}

		return [
			{
				role: 'data',
				config: buildRepeatQueryConfig({
					data,
					column,
					filterConditions,
					where,
					dialect: env.dialect
				})
			}
		];
	}
};
