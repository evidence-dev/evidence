import type { ComponentSql } from '../../../../../component-sql';
import type { SQLQueryConfig } from '../../../../../common/sql-options';
import { processColumnExpression } from '../../../../../common/sql-expression-utils';
import type { ReferenceLineDynamicProps, ReferenceLineProps } from './types';

/** Query-backed when it has `data` and no literal coordinates; otherwise drawn statically. */
export function isDynamicReferenceLine(
	props: ReferenceLineProps
): props is ReferenceLineDynamicProps {
	const { data, x, y, x1, y1, x2, y2 } = props;
	return Boolean(
		data &&
		typeof x !== 'number' &&
		typeof y !== 'number' &&
		typeof x1 !== 'number' &&
		typeof y1 !== 'number' &&
		typeof x2 !== 'number' &&
		typeof y2 !== 'number'
	);
}

export const referenceLineSql: ComponentSql<ReferenceLineProps, undefined, SQLQueryConfig> = {
	queries(props, env) {
		if (!isDynamicReferenceLine(props)) return [];
		const { data, label, x, y, x1, y1, x2, y2 } = props;
		const { resolveSql } = env.resolvers;
		const where = resolveSql(props.where) ?? props.where;

		// Convert columns to processed column expressions
		const columns = [];
		if (x) columns.push(processColumnExpression({ value: x }, env.dialect));
		if (y) columns.push(processColumnExpression({ value: y }, env.dialect));
		if (x1) columns.push(processColumnExpression({ value: x1 }, env.dialect));
		if (y1) columns.push(processColumnExpression({ value: y1 }, env.dialect));
		if (x2) columns.push(processColumnExpression({ value: x2 }, env.dialect));
		if (y2) columns.push(processColumnExpression({ value: y2 }, env.dialect));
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
