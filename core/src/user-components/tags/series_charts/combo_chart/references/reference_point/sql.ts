import type { ComponentSql } from '../../../../../component-sql';
import type { SQLQueryConfig } from '../../../../../common/sql-options';
import { processColumnExpression } from '../../../../../common/sql-expression-utils';
import type { ReferencePointDynamicProps, ReferencePointProps } from './types';

/** Query-backed when it has `data` and no literal coordinates; otherwise drawn statically. */
export function isDynamicReferencePoint(
	props: ReferencePointProps
): props is ReferencePointDynamicProps {
	const { data, x, y } = props;
	return Boolean(data && typeof x !== 'number' && typeof y !== 'number');
}

export const referencePointSql: ComponentSql<ReferencePointProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		if (!isDynamicReferencePoint(props)) return [];
		const { data, label, x, y } = props;
		const { resolveSql } = env.resolvers;
		const where = resolveSql(props.where) ?? props.where;

		// Convert columns to processed column expressions
		const columns = [];
		if (x) columns.push(processColumnExpression({ value: x }, env.dialect));
		if (y) columns.push(processColumnExpression({ value: y }, env.dialect));
		if (label) columns.push(processColumnExpression({ value: label }, env.dialect));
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
