import type { ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { extractSQLProps, type SQLQueryConfig } from '../../common/sql-options';
import type { schema } from './schema';

export type DownloadSqlProps = UserComponentProps<typeof schema>;

/**
 * The query a download button runs when clicked. It runs through the connection
 * directly rather than a Query, and without the project's date anchor (see
 * DownloadModel.fetchData), but the config is the same shape.
 */
export const downloadSql: ComponentSql<DownloadSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const { resolveText, resolveSql } = env.resolvers;
		const resolvedData = resolveText(attributes.data);
		const resolvedWhere = resolveSql(attributes.where);

		const sqlProps = extractSQLProps(attributes);

		return [
			{
				role: 'data',
				config: {
					tableExpressionName: resolvedData,
					columns: [], // Empty columns array means select all
					filterIds: attributes.filters || [],
					...sqlProps,
					where: resolvedWhere, // Override where with resolved version
					// Default to 2000 rows, but allow users to specify up to MAX_DOWNLOAD_LIMIT
					limit: attributes.limit ?? 2000
				}
			}
		];
	}
};
