import type { ComponentSql } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import { extractSQLProps, type SQLProps, type SQLQueryConfig } from '../../common/sql-options';
import { buildCustomEchartSQLConfig } from './build-custom-echart-sql';
import type { schema } from './schema';

export type CustomEchartSqlProps = UserComponentProps<typeof schema> & SQLProps;

export const customEchartSql: ComponentSql<CustomEchartSqlProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		const { resolveText, resolveSql } = env.resolvers;
		const { where: rawWhere, having, limit, order, qualify } = extractSQLProps(props);
		const resolvedTableName = resolveText(props.data);
		const where = resolveSql(props.where) ?? rawWhere;
		const resolvedDateRange = resolveText(props.date_range) ?? props.date_range;

		return [
			{
				role: 'data',
				config: buildCustomEchartSQLConfig({
					data: resolvedTableName,
					filters: props.filters,
					where,
					date_range: resolvedDateRange,
					having,
					qualify,
					order,
					limit,
					dialect: env.dialect
				})
			}
		];
	}
};
