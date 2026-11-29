import type { ComponentSql } from '../../../component-sql';
import type { UserComponentProps } from '../../../types';
import type { SQLQueryConfig } from '../../../common/sql-options';
import { extractSQLProps } from '../../../common/sql-options';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import type { schema } from './schema';

export type IfSqlProps = UserComponentProps<typeof schema>;

export const ifSql: ComponentSql<IfSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const { resolveText, resolveSql } = env.resolvers;
		const sqlProps = extractSQLProps(attributes);
		return [
			{
				role: 'data',
				config: {
					// Left raw on purpose: generateSQLQuery resolves and quotes it. Resolving an
					// inline query here would leave a subquery for that guard to quote as a name.
					tableExpressionName: resolveText(attributes.data),
					columns: [
						processColumnExpression(
							{ value: 'COUNT(*) as row_count', type: 'measure' },
							env.dialect
						)
					],
					filterIds: attributes.filters,
					...sqlProps,
					where: resolveSql(attributes.where)
				}
			}
		];
	}
};
