import type { ComponentSql, ComponentSqlEnv } from '../../component-sql';
import type { UserComponentProps } from '../../types';
import type { SQLQueryConfig } from '../../common/sql-options';
import { extractSQLProps } from '../../common/sql-options';
import { buildImageSQLConfig } from './build-image-sql';
import type { schema } from './schema';

export type ImageSqlProps = UserComponentProps<typeof schema>;

/** The resolved attributes the query is built from; the model reuses them for display. */
export function resolveImageSqlInputs(attributes: ImageSqlProps, env: ComponentSqlEnv) {
	const { resolveText, resolveColumn, resolveSql } = env.resolvers;
	return {
		isDataDriven: Boolean(attributes.data),
		data: resolveText(attributes.data),
		column: resolveColumn(attributes.column),
		darkColumn: resolveColumn(attributes.dark_column),
		descriptionColumn: resolveColumn(attributes.description_column),
		where: resolveSql(attributes.where)
	};
}

export const imageSql: ComponentSql<ImageSqlProps, undefined, SQLQueryConfig> = {
	queries(attributes, env) {
		const inputs = resolveImageSqlInputs(attributes, env);
		if (!inputs.isDataDriven) return [];
		if (!inputs.data || !inputs.column) return [];

		const sqlProps = extractSQLProps(attributes);

		return [
			{
				role: 'data',
				config: buildImageSQLConfig({
					data: inputs.data,
					column: inputs.column,
					dark_column: inputs.darkColumn,
					description_column: inputs.descriptionColumn,
					where: inputs.where,
					qualify: sqlProps.qualify,
					order: sqlProps.order,
					filters: attributes.filters,
					limit: attributes.limit,
					dialect: env.dialect
				})
			}
		];
	}
};
