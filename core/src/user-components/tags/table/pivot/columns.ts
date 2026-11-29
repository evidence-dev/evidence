import type { UserComponentProps } from '../../../types';
import type { ComponentSqlEnv } from '../../../component-sql';
import type { UnifiedColumnDefinition } from '../unified-column-definition.types';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import { getDefaultFormatForDateGrain } from '../../../common/date-options';
import type { schema } from './schema';

export type PivotAttributes = UserComponentProps<typeof schema>;

/** The column a `{% pivot %}` adds to its table's query. */
export function pivotColumn(
	attributes: PivotAttributes,
	env: ComponentSqlEnv
): UnifiedColumnDefinition {
	const { resolveText, resolveColumn } = env.resolvers;
	const resolvedValue = resolveColumn(attributes.value);
	const resolvedFmt = resolveText(attributes.fmt);
	const resolvedDateGrain = resolveText(attributes.date_grain);

	const processedColumn = processColumnExpression(
		{
			value: resolvedValue,
			type: 'pivot',
			dateGrain: resolvedDateGrain,
			firstDayOfWeek: env.firstDayOfWeek
		},
		env.dialect
	);

	const { sort } = attributes;
	const fmt = resolvedFmt ?? getDefaultFormatForDateGrain(resolvedDateGrain);

	const { sqlWithAlias, sqlWithoutAlias, alias, isComplexExpression, isTemporalDateGrain } =
		processedColumn;

	return {
		type: 'pivot',
		processedColumnExpression: processedColumn,
		sqlWithAlias,
		alias,
		columnIdForRendering: alias, // For pivots, always use the alias
		sqlWithoutAlias, // The expression after transformations but without alias
		isComplexExpression, // Track complexity for subtotal handling
		fmt,
		date_grain: resolvedDateGrain,
		sort,
		isTemporalDateGrain: isTemporalDateGrain
	};
}
