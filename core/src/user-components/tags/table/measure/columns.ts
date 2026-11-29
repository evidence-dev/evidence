import type { UserComponentProps } from '../../../types';
import type { ComponentSqlEnv } from '../../../component-sql';
import type { UnifiedColumnDefinition } from '../unified-column-definition.types';
import {
	applyAggregateFilter,
	hasAgg,
	processColumnExpression,
	type ProcessedColumnExpression
} from '../../../common/sql-expression-utils';
import { getDateRangeShorthand, processDateRange } from '../../../common/date-options';
import { resolveComparisonFromSelector } from '../../../common/parse-comparison-selector';
import { resolveMetric } from '../../../../metrics/resolve-metric';
import type { schema } from './schema';
import type { schema as tableSchema } from '../schema';

export type MeasureAttributes = UserComponentProps<typeof schema>;

type TableColumnProps = Pick<
	UserComponentProps<typeof tableSchema>,
	'dimensions' | 'measures' | 'pivots'
>;

/**
 * `metric="revenue"` resolves the aggregate SQL, format, and label from the
 * catalog (shared helper, same as big_value/charts). The metric's base also
 * feeds the parent table's FROM.
 */
export function measureMetric(attributes: MeasureAttributes, env: ComponentSqlEnv) {
	const resolvedMetric = env.resolvers.resolveText(attributes.metric);
	const metricCompiled = resolveMetric(env.metricsCatalog, resolvedMetric, env.dialect);
	return { resolvedMetric, metricCompiled };
}

/**
 * The columns a `{% measure %}` adds to its table's query: the measure itself plus
 * hidden fragment columns (scale_column, conditional_colors) for colour viz.
 * `parentTable` is the table's array-form column props, so a fragment column the
 * table already selects isn't added twice.
 */
export function measureColumns(
	attributes: MeasureAttributes,
	env: ComponentSqlEnv,
	parentTable: TableColumnProps | undefined
): UnifiedColumnDefinition[] {
	const { resolveText, resolveColumn, resolveBoolean } = env.resolvers;
	const { resolvedMetric, metricCompiled } = measureMetric(attributes, env);

	// Resolve attributes with variable interpolation. In metric mode the value is
	// the metric's aggregate expression, aliased by the metric name.
	const resolvedValue = ((): string => {
		if (metricCompiled?.valueExpression) {
			return `${metricCompiled.valueExpression} AS ${env.dialect.quoteAlias(metricCompiled.name)}`;
		}
		return resolveColumn(attributes.value) ?? '';
	})();
	// Explicit title/fmt win; otherwise inherit the metric's label/format.
	const resolvedTitle = resolveText(attributes.title) ?? metricCompiled?.displayLabel;
	const resolvedInfo = resolveText(attributes.info);
	const resolvedInfo_link = resolveText(attributes.info_link);
	const resolvedInfo_link_title = resolveText(attributes.info_link_title);
	const resolvedFmt = (() => {
		const explicit = resolveText(attributes.fmt);
		if (explicit) return explicit;
		return metricCompiled?.columnFormats[metricCompiled.name];
	})();
	const resolvedHide = resolveBoolean(attributes.hide);

	// Resolve nested objects - recursively handles all string properties
	const resolvedDateRange = (() => {
		if (!attributes.date_range) return undefined;
		return resolveText(attributes.date_range);
	})();

	// Resolve comparison.compare_vs for variables and selector config
	const resolvedComparison = (() => {
		if (!attributes.comparison) return undefined;

		// Process variables in compare_vs (might be a selector reference like "{{comp}}")
		const processedCompareVs = resolveText(attributes.comparison.compare_vs);

		// Build comparison with resolved compare_vs, keeping original types
		const processedComparison = {
			...attributes.comparison,
			compare_vs: processedCompareVs
		};

		// Then resolve selector config if compare_vs contains a JSON config
		return resolveComparisonFromSelector(processedComparison);
	})();

	const resolvedSparklineOptions = (() => {
		if (!attributes.sparkline_options) return undefined;
		return resolveText(attributes.sparkline_options);
	})();

	const resolvedViz = resolveText(attributes.viz);
	const resolvedFmtColumn = resolveColumn(attributes.fmt_column);

	const processedColumn: ProcessedColumnExpression = (() => {
		const comparison = resolvedComparison;
		return processColumnExpression(
			{
				value: resolvedValue,
				type: 'measure',
				dateRange: resolvedDateRange, // Use resolved date range
				isTableSparkline: attributes.viz === 'sparkline',
				isTableComparison: !!(comparison && comparison.compare_vs),
				comparisonType: comparison?.compare_vs,
				firstDayOfWeek: env.firstDayOfWeek,
				anchorDate: env.anchorDate
			},
			env.dialect
		);
	})();

	// Metric reference that didn't resolve → no column (edit-time validation
	// flags it); never emit a broken column.
	if (resolvedMetric && !metricCompiled) return [];

	const {
		sort,
		red_negatives,
		hide_column_totals,
		hide_row_totals,
		viz_include_subtotals,
		delta_options,
		bar_options,
		color_options,
		align,
		column_group
	} = attributes;
	// Use resolved versions for props with variable support
	const fmt_column = resolvedFmtColumn;
	const viz = resolvedViz;
	const sparkline_options = resolvedSparklineOptions;
	const fmt = resolvedFmt;
	const hide = resolvedHide as boolean | undefined;

	// Use resolved comparison with interpolated variables
	const comparison = resolvedComparison;
	const comparison_display_type = comparison?.display_type ?? 'pct';
	const target = comparison?.target;

	// Calculate base column metadata once for all measure types
	const baseExpression = processedColumn.sqlWithoutAlias;
	const alias = processedColumn.alias;

	const appliedTransformations = {
		dateRange: resolvedDateRange?.range,
		dateRangeShorthand: resolvedDateRange?.range
			? getDateRangeShorthand(resolvedDateRange.range)
			: undefined,
		hasDateFiltering: processedColumn.hasDateRange,
		hasAgg: processedColumn.hasAgg
	};

	// Process scale_column expression if specified (for color viz)
	// Store processed info for reuse when adding fragment column
	let scaleColumnInfo:
		| { original: string; processed: ProcessedColumnExpression; alias: string }
		| undefined;
	let conditionalColorsInfo:
		| { original: string; processed: ProcessedColumnExpression; alias: string }
		| undefined;
	let processedColorOptions = color_options;

	if (color_options?.scale_column && viz === 'color') {
		const scaleColumnProcessed = processColumnExpression(
			{
				value: color_options.scale_column,
				type: 'measure',
				firstDayOfWeek: env.firstDayOfWeek
			},
			env.dialect
		);

		scaleColumnInfo = {
			original: color_options.scale_column,
			processed: scaleColumnProcessed,
			alias: scaleColumnProcessed.alias
		};

		// Update color_options to use the processed alias instead of the original expression
		processedColorOptions = {
			...color_options,
			scale_column: scaleColumnProcessed.alias
		};
	}

	if (color_options?.conditional_colors && viz === 'color') {
		const conditionalColorsProcessed = processColumnExpression(
			{
				value: color_options.conditional_colors,
				type: 'measure',
				firstDayOfWeek: env.firstDayOfWeek
			},
			env.dialect
		);

		conditionalColorsInfo = {
			original: color_options.conditional_colors,
			processed: conditionalColorsProcessed,
			alias: conditionalColorsProcessed.alias
		};

		// Update color_options to use the processed alias
		processedColorOptions = processedColorOptions
			? {
					...processedColorOptions,
					conditional_colors: conditionalColorsProcessed.alias
				}
			: {
					conditional_colors: conditionalColorsProcessed.alias,
					scale_mode: 'individual' as const
				};
	}

	// Base configuration shared by all measure types
	const baseConfig = {
		type: 'measure' as const,
		baseExpression,
		appliedTransformations,
		// Display properties
		fmt: fmt,
		fmt_column: fmt_column,
		title: resolvedTitle,
		info: resolvedInfo,
		info_link: resolvedInfo_link,
		info_link_title: resolvedInfo_link_title,
		hide: hide,
		sort: sort,
		red_negatives: red_negatives,
		// Only include hide props if explicitly set (not undefined)
		...(hide_column_totals !== undefined && { hide_column_totals: hide_column_totals }),
		...(hide_row_totals !== undefined && { hide_row_totals: hide_row_totals }),
		// New flat structure
		viz: viz,
		viz_include_subtotals: viz_include_subtotals,
		// Individual visualization options
		delta_options: delta_options,
		sparkline_options: sparkline_options,
		bar_options: bar_options,
		color_options: processedColorOptions,
		// Column grouping
		column_group: column_group
	};

	// Determine configuration based on measure type
	let defaultAlign: 'left' | 'right' | 'center' = 'right';
	const additionalProps: Record<string, unknown> = {};

	// Handle sparkline measures
	if (viz === 'sparkline') {
		defaultAlign = 'center';

		additionalProps.sparklineVizConfig = {
			id: processedColumn.alias, // Use processed alias (already has sparkline suffix)
			x: sparkline_options?.x,
			y: processedColumn.sqlWithoutAlias, // Use processed SQL expression
			type: sparkline_options?.type ?? 'line',
			color: sparkline_options?.color,
			title: resolvedTitle,
			info: resolvedInfo,
			info_link: resolvedInfo_link,
			info_link_title: resolvedInfo_link_title,
			fit_to_data: sparkline_options?.fit_to_data ?? false,
			date_range: sparkline_options?.date_range || resolvedDateRange,
			date_grain: sparkline_options?.date_grain ?? 'month'
		};
	}

	// Handle comparison measures
	const hasComparison = comparison && comparison.compare_vs;

	if (hasComparison) {
		// Process target column with date filtering if needed
		let processedTargetColumn = target;
		if (comparison!.compare_vs === 'target' && target && appliedTransformations.hasDateFiltering) {
			const anchorDate = env.anchorDate;
			const processed = processDateRange(
				resolvedDateRange?.range,
				resolvedDateRange?.date,
				anchorDate,
				env.firstDayOfWeek,
				env.dialect
			);
			if (processed.whereClause) {
				const targetNeedsAggregation = !hasAgg(target, env.dialect);
				const targetBase = targetNeedsAggregation ? `sum(${target})` : target;
				processedTargetColumn = applyAggregateFilter(
					targetBase,
					processed.whereClause,
					env.dialect
				);
			}
		}

		additionalProps.comparison = {
			compare_vs: comparison!.compare_vs as 'prior year' | 'prior period' | 'target' | 'benchmark',
			display_type: comparison_display_type,
			id: alias, // Use the processed alias directly (this determines SQL column names)
			name: comparison!.name as string | undefined, // Custom comparison name for display
			date_range: resolvedDateRange,
			targetColumn:
				comparison!.compare_vs === 'target' && processedTargetColumn
					? processedTargetColumn
					: undefined,
			benchmark: comparison!.benchmark,
			abs_fmt: comparison!.abs_fmt,
			pct_fmt: comparison!.pct_fmt,
			hide_pct: comparison!.hide_pct
		};
	}

	// Track fragment column aliases
	// Fragment columns are hidden columns added to the SQL query to support visualization features.
	// They need to be tracked here so they can be pivoted alongside their parent measure.
	// To add a new fragment column: 1) create it and push to columnsToReturn, 2) push its alias here
	const fragmentAliases: string[] = [];

	// Build columnIdForRendering - use simple alias + display type for cleaner titles
	const columnIdForRendering = hasComparison ? `${alias}_${comparison_display_type}` : alias;

	// Build final configuration
	const mainColumn: UnifiedColumnDefinition = {
		...baseConfig,
		...additionalProps,
		processedColumnExpression: processedColumn,
		sqlWithAlias: processedColumn.sqlWithAlias,
		alias: processedColumn.alias,
		columnIdForRendering: columnIdForRendering,
		sqlWithoutAlias: processedColumn.sqlWithoutAlias,
		isComplexExpression: processedColumn.isComplexExpression,
		align: align !== undefined ? align : defaultAlign,
		fragmentColumnAliases: undefined // Will be set below if there are fragments
	};

	const columnsToReturn: UnifiedColumnDefinition[] = [mainColumn];

	// === FRAGMENT COLUMNS ===
	// Fragment columns are hidden columns added to SQL for visualization data (colors, scale values, etc.)
	// Pattern: 1) Create column with hide:true, 2) Push to columnsToReturn, 3) Push alias to fragmentAliases
	// The pivot logic will automatically duplicate these for each pivot value alongside the parent measure

	// Add scale_column as a hidden fragment column if specified and it's for color viz
	if (scaleColumnInfo) {
		const { processed: scaleColumnProcessed } = scaleColumnInfo;

		// Check if this column/expression is already defined in the table
		const propDimensions = parentTable?.dimensions || [];
		const propMeasures = parentTable?.measures || [];
		const propPivots = parentTable?.pivots || [];

		// Extract aliases from prop-based columns
		const processAndGetAlias = (expr: string) => {
			const processed = processColumnExpression(
				{
					value: expr,
					type: 'dimension',
					firstDayOfWeek: env.firstDayOfWeek
				},
				env.dialect
			);
			return processed.alias;
		};

		const existingAliases = [
			...propDimensions.filter((d): d is string => typeof d === 'string').map(processAndGetAlias),
			...propMeasures.filter((m): m is string => typeof m === 'string').map(processAndGetAlias),
			...propPivots.filter((p): p is string => typeof p === 'string').map(processAndGetAlias)
		];

		// Only add scale_column if it's not already defined
		if (!existingAliases.includes(scaleColumnProcessed.alias)) {
			// Determine the SQL to use based on whether it already has aggregation
			let sqlExpression: string;
			if (scaleColumnProcessed.hasAgg) {
				// Already aggregated (e.g., "sum(sc)")
				sqlExpression = scaleColumnProcessed.sqlWithAlias;
			} else {
				// Not aggregated - wrap with the dialect's any-value aggregate and use
				// the processed alias. For simple columns like "sc", alias is "sc"
				// For expressions, alias is generated from the expression
				sqlExpression = `${env.dialect.anyValue(scaleColumnProcessed.sqlWithoutAlias)} as ${scaleColumnProcessed.alias}`;
			}

			// Process the final expression
			const finalProcessed = processColumnExpression(
				{
					value: sqlExpression,
					type: 'measure',
					firstDayOfWeek: env.firstDayOfWeek
				},
				env.dialect
			);

			columnsToReturn.push({
				type: 'measure',
				processedColumnExpression: finalProcessed,
				sqlWithAlias: finalProcessed.sqlWithAlias,
				alias: finalProcessed.alias,
				columnIdForRendering: finalProcessed.alias,
				sqlWithoutAlias: finalProcessed.sqlWithoutAlias,
				isComplexExpression: finalProcessed.isComplexExpression,
				hide: true, // Hide this column from display
				align: 'right'
			});

			// Track this fragment column
			fragmentAliases.push(finalProcessed.alias);
		}
	}

	// Add conditional_colors as a hidden fragment column if specified and it's for color viz
	if (conditionalColorsInfo) {
		const { processed: conditionalColorsProcessed } = conditionalColorsInfo;

		// Determine the SQL to use based on whether it already has aggregation
		let sqlExpression: string;
		if (conditionalColorsProcessed.hasAgg) {
			// Already aggregated
			sqlExpression = conditionalColorsProcessed.sqlWithAlias;
		} else {
			// Not aggregated - wrap with the dialect's any-value aggregate
			sqlExpression = `${env.dialect.anyValue(conditionalColorsProcessed.sqlWithoutAlias)} as ${conditionalColorsProcessed.alias}`;
		}

		// Process the final expression
		const finalProcessed = processColumnExpression(
			{
				value: sqlExpression,
				type: 'measure',
				firstDayOfWeek: env.firstDayOfWeek
			},
			env.dialect
		);

		columnsToReturn.push({
			type: 'measure',
			processedColumnExpression: finalProcessed,
			sqlWithAlias: finalProcessed.sqlWithAlias,
			alias: finalProcessed.alias,
			columnIdForRendering: finalProcessed.alias,
			sqlWithoutAlias: finalProcessed.sqlWithoutAlias,
			isComplexExpression: finalProcessed.isComplexExpression,
			hide: true, // Hide this column from display
			align: 'right'
		});

		// Track this fragment column
		fragmentAliases.push(finalProcessed.alias);
	}

	// Set fragmentColumnAliases on main column if we have any fragments
	if (fragmentAliases.length > 0) {
		mainColumn.fragmentColumnAliases = fragmentAliases;
	}

	return columnsToReturn;
}
