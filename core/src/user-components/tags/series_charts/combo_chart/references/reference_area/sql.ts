import type { ComponentSql } from '../../../../../component-sql';
import type { SQLQueryConfig } from '../../../../../common/sql-options';
import { processColumnExpression } from '../../../../../common/sql-expression-utils';
import type { ReferenceAreaDynamicProps, ReferenceAreaProps } from './types';

/** Query-backed when it has `data` and no literal bounds; otherwise drawn statically. */
export function isDynamicReferenceArea(
	props: ReferenceAreaProps
): props is ReferenceAreaDynamicProps {
	const { data, x_min, x_max, y_min, y_max } = props;
	return Boolean(
		data &&
		typeof x_min !== 'number' &&
		typeof x_max !== 'number' &&
		typeof y_min !== 'number' &&
		typeof y_max !== 'number'
	);
}

export const referenceAreaSql: ComponentSql<ReferenceAreaProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		if (!isDynamicReferenceArea(props)) return [];
		const { data, label, x_min, x_max, y_min, y_max } = props;
		const { resolveSql } = env.resolvers;
		const where = resolveSql(props.where) ?? props.where;

		// Convert columns to processed column expressions
		const columns = [];
		if (label) columns.push(processColumnExpression({ value: label }, env.dialect));
		if (x_min) columns.push(processColumnExpression({ value: x_min }, env.dialect));
		if (x_max) columns.push(processColumnExpression({ value: x_max }, env.dialect));
		if (y_min) columns.push(processColumnExpression({ value: y_min }, env.dialect));
		if (y_max) columns.push(processColumnExpression({ value: y_max }, env.dialect));
		if (columns.length === 0) return [];

		return [
			{
				role: 'reference',
				config: {
					tableExpressionName: data,
					columns,
					filterIds: props.filters,
					where
				}
			}
		];
	}
};
