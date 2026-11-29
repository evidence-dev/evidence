import type { UserComponentProps } from '../../../types';
import type { ComponentSqlEnv } from '../../../component-sql';
import type { UnifiedColumnDefinition } from '../unified-column-definition.types';
import { processColumnExpression } from '../../../common/sql-expression-utils';
import { getDefaultFormatForDateGrain } from '../../../common/date-options';
import type { schema } from './schema';

export type DimensionAttributes = UserComponentProps<typeof schema>;

/**
 * The columns a `{% dimension %}` adds to its table's query: the dimension itself,
 * plus hidden image / logo / link / conditional-colour measures.
 */
export function dimensionColumns(
	attributes: DimensionAttributes,
	env: ComponentSqlEnv
): UnifiedColumnDefinition[] {
	const { resolveText, resolveColumn, resolveBoolean } = env.resolvers;
	const { dialect } = env;
	const resolvedValue = resolveColumn(attributes.value);
	const resolvedTitle = resolveText(attributes.title);
	const resolvedInfo = resolveText(attributes.info);
	const resolvedInfo_link = resolveText(attributes.info_link);
	const resolvedInfo_link_title = resolveText(attributes.info_link_title);
	const resolvedFmt = resolveText(attributes.fmt);
	const resolvedImage = resolveColumn(attributes.image);
	const resolvedLogo = resolveColumn(attributes.logo);
	const resolvedLink = resolveColumn(attributes.link);
	const resolvedLinkLabel = resolveText(attributes.link_label);
	const resolvedDateGrain = resolveText(attributes.date_grain);
	const resolvedHide = resolveBoolean(attributes.hide);
	const resolvedRepeatValues = attributes.repeat_values;
	const resolvedConditionalColors = resolveColumn(attributes.conditional_colors);

	const processedColumn = processColumnExpression(
		{
			value: resolvedValue,
			type: 'dimension',
			dateGrain: resolvedDateGrain,
			firstDayOfWeek: env.firstDayOfWeek
		},
		dialect
	);

	const imageMeasure = ((): UnifiedColumnDefinition | undefined => {
		if (!resolvedImage) return undefined;

		const { alias } = processedColumn;
		const image = resolvedImage;

		return {
			type: 'measure',
			processedColumnExpression: {
				sqlWithAlias: `${dialect.anyValue(image)} AS ${dialect.quoteAlias(`__image_${alias}`)}`,
				sqlWithoutAlias: dialect.anyValue(image),
				sqlWithoutDateFiltersOrAlias: dialect.anyValue(image),
				alias: `__image_${alias}`,
				displayAlias: `__image_${alias}`,
				type: 'measure',
				isComplexExpression: false,
				hasAgg: true,
				isTemporalDateGrain: false,
				hasDateGrain: false,
				hasDateRange: false,
				isTableComparison: false,
				isTableSparkline: false
			},
			sqlWithAlias: `${dialect.anyValue(image)} AS ${dialect.quoteAlias(`__image_${alias}`)}`,
			alias: `__image_${alias}`,
			columnIdForRendering: `__image_${alias}`,
			sqlWithoutAlias: dialect.anyValue(image),
			isComplexExpression: false,
			hide: true, // Always hidden
			align: 'left'
		};
	})();

	const logoMeasure = ((): UnifiedColumnDefinition | undefined => {
		if (!resolvedLogo) return undefined;

		const { alias } = processedColumn;
		const logo = resolvedLogo;

		return {
			type: 'measure',
			processedColumnExpression: {
				sqlWithAlias: `${dialect.anyValue(logo)} AS ${dialect.quoteAlias(`__logo_${alias}`)}`,
				sqlWithoutAlias: dialect.anyValue(logo),
				sqlWithoutDateFiltersOrAlias: dialect.anyValue(logo),
				alias: `__logo_${alias}`,
				displayAlias: `__logo_${alias}`,
				type: 'measure',
				isComplexExpression: false,
				hasAgg: true,
				isTemporalDateGrain: false,
				hasDateGrain: false,
				hasDateRange: false,
				isTableComparison: false,
				isTableSparkline: false
			},
			sqlWithAlias: `${dialect.anyValue(logo)} AS ${dialect.quoteAlias(`__logo_${alias}`)}`,
			alias: `__logo_${alias}`,
			columnIdForRendering: `__logo_${alias}`,
			sqlWithoutAlias: dialect.anyValue(logo),
			isComplexExpression: false,
			hide: true, // Always hidden
			align: 'left'
		};
	})();

	const linkMeasure = ((): UnifiedColumnDefinition | undefined => {
		if (!resolvedLink) return undefined;

		const { alias } = processedColumn;
		const link = resolvedLink;

		return {
			type: 'measure',
			processedColumnExpression: {
				sqlWithAlias: `${dialect.anyValue(link)} AS ${dialect.quoteAlias(`__link_${alias}`)}`,
				sqlWithoutAlias: dialect.anyValue(link),
				sqlWithoutDateFiltersOrAlias: dialect.anyValue(link),
				alias: `__link_${alias}`,
				displayAlias: `__link_${alias}`,
				type: 'measure',
				isComplexExpression: false,
				hasAgg: true,
				isTemporalDateGrain: false,
				hasDateGrain: false,
				hasDateRange: false,
				isTableComparison: false,
				isTableSparkline: false
			},
			sqlWithAlias: `${dialect.anyValue(link)} AS ${dialect.quoteAlias(`__link_${alias}`)}`,
			alias: `__link_${alias}`,
			columnIdForRendering: `__link_${alias}`,
			sqlWithoutAlias: dialect.anyValue(link),
			isComplexExpression: false,
			hide: true, // Always hidden
			align: 'left'
		};
	})();

	const conditionalColorsMeasure = ((): UnifiedColumnDefinition | undefined => {
		if (!resolvedConditionalColors) return undefined;

		const { alias: dimensionAlias } = processedColumn;
		const ccAlias = dialect.formatAlias(`__cc_${dimensionAlias}`);

		const processed = processColumnExpression(
			{
				value: resolvedConditionalColors,
				type: 'measure',
				firstDayOfWeek: env.firstDayOfWeek
			},
			dialect
		);

		// Use a stable alias derived from the dimension name (__cc_<dim>) to
		// guarantee uniqueness — two dimensions with identical conditional_colors
		// SQL would collide if we derived from the expression.
		const sqlExpression = processed.hasAgg
			? `${processed.sqlWithoutAlias} AS ${ccAlias}`
			: `${dialect.anyValue(processed.sqlWithoutAlias)} AS ${ccAlias}`;

		const finalProcessed = processColumnExpression(
			{
				value: sqlExpression,
				type: 'measure',
				firstDayOfWeek: env.firstDayOfWeek
			},
			dialect
		);

		return {
			type: 'measure',
			processedColumnExpression: finalProcessed,
			sqlWithAlias: finalProcessed.sqlWithAlias,
			alias: finalProcessed.alias,
			columnIdForRendering: finalProcessed.alias,
			sqlWithoutAlias: finalProcessed.sqlWithoutAlias,
			isComplexExpression: finalProcessed.isComplexExpression,
			hide: true,
			align: 'right'
		};
	})();

	const dimension = ((): UnifiedColumnDefinition => {
		const { sqlWithAlias, sqlWithoutAlias, alias, isComplexExpression, isTemporalDateGrain } =
			processedColumn;

		const fmt = resolvedFmt ?? getDefaultFormatForDateGrain(resolvedDateGrain);

		// When conditional_colors is present, attach viz:'color' and color_options
		// so the existing color viz rendering path handles dimension cells too
		const colorVizProps: Partial<UnifiedColumnDefinition> = conditionalColorsMeasure
			? {
					viz: 'color',
					color_options: {
						conditional_colors: conditionalColorsMeasure.alias,
						scale_mode: 'individual' as const
					},
					fragmentColumnAliases: [conditionalColorsMeasure.alias]
				}
			: {};

		return {
			type: 'dimension',
			processedColumnExpression: processedColumn,
			sqlWithAlias,
			alias,
			columnIdForRendering: alias,
			sqlWithoutAlias,
			isComplexExpression,
			// Display properties
			title: resolvedTitle,
			align: attributes.align,
			info: resolvedInfo,
			info_link: resolvedInfo_link,
			info_link_title: resolvedInfo_link_title,
			wrap: attributes.wrap,
			hide: resolvedHide as boolean | undefined,
			date_grain: resolvedDateGrain,
			fmt,
			sort: attributes.sort,
			isTemporalDateGrain: isTemporalDateGrain,
			// Content and link properties (flat)
			html: attributes.html,
			image_options: attributes.image_options,
			image: resolvedImage,
			logo: resolvedLogo,
			logo_options: attributes.logo_options,
			link: resolvedLink,
			link_label: resolvedLinkLabel,
			link_new_tab: attributes.link_new_tab,
			// Column grouping
			column_group: attributes.column_group,
			// Repeat control
			repeat_values: resolvedRepeatValues,
			// Conditional colors (reuses the measure color viz path)
			...colorVizProps
		};
	})();

	return [dimension, imageMeasure, logoMeasure, linkMeasure, conditionalColorsMeasure].filter(
		(x): x is NonNullable<typeof x> => Boolean(x)
	);
}
