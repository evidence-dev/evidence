import type { SeriesOption } from 'echarts';
import merge from 'lodash/merge';
import type { SeriesProps } from './Series.svelte';
import { generateSeriesConfig, type SeriesConfigOptions } from './seriesConfig';
import { getSeriesSourceRows, setSeriesSourceRows } from './series-source-rows';
import {
	transformToPercentageStack,
	getOriginalValue,
	type PercentageSeriesOption
} from './percentageStack';
import { formatValue } from '../../../../formatValue';
import type { Column } from '../../../../interfaces/query-service';
import { getEchartsType, type EChartsAxisType } from '../../../../common/typeConversions';
import { getMinMax } from '../../../../getMinMax';
import type { YAxisModel } from '../YAxisModel.svelte';
import type { OptionName } from 'echarts/types/src/util/types.js';
import { Query } from '../../../../../Query.svelte';
import type { HandleMissing } from '../../../../common/fill-gaps';
import type { DateGrain } from '../../../../common/date-options';
import type { SharedQueryContext } from '../combo-chart-context';
import {
	processColumnExpression,
	type ProcessedColumnExpression
} from '../../../../common/sql-expression-utils';
import type { SQLQueryConfig } from '../../../../common/sql-options';
import { VariableProcessor } from '../../../../../filter-variables/VariableProcessor';
import { createResolvers, type Resolvers } from '../../../../common/use-variable-processing';
import { type ProcessedTooltipField, type TooltipField } from '../../../../common/tooltip-fields';
import { type ResolvedMetric } from '../../../../../metrics/resolve-metric';
import { resolveSeriesSqlInputs } from '../sql';
import { componentSqlEnv } from '../../../../component-sql';
import type { MetricsCatalog } from '../../../../../metrics/metrics-catalog';
import type { SqlDialect } from '../../../../../sql-dialect';
import type { QueryDependencies } from '../../../../../Query.svelte';
import { type CrossFilterBinding } from '../../../../../cross-filter/cross-filter-binding.svelte';

export class SeriesModel {
	readonly props: SeriesProps;

	// Shared context from parent ComboChart (reactive via getter)
	readonly sharedContext: SharedQueryContext;

	// Variable processing
	readonly #variableProcessor: VariableProcessor | null;
	readonly #resolvers: Resolvers;

	// Resolved props (after variable interpolation). `resolvedY` is undefined in
	// metric mode — `metricCompiled.valueExpression` supplies the aggregate then.
	readonly resolvedY: string | undefined;
	readonly resolvedMetric: string | unknown[] | undefined;
	readonly resolvedSeries: string | undefined;
	readonly resolvedSize: string | undefined;
	readonly resolvedFmt: string | undefined;
	readonly resolvedDataLabels: SeriesProps['data_labels'];
	readonly resolvedTooltipFields: TooltipField[] | undefined;

	/**
	 * Compiled metric (base + aggregate expression + declared format), or
	 * undefined for raw-mode series. When set, `queryConfig` swaps this series'
	 * data table and `y` expression with the metric's, so cross-base metric
	 * children each run against their own base.
	 */
	readonly metricCompiled: ResolvedMetric | undefined;

	/** The chart's cross-filter, resolved against this series' metric base (used in metric mode only). */
	readonly crossFilter: CrossFilterBinding | undefined;

	/**
	 * Processed tooltip fields ready to consume in the chart formatter. Kept
	 * separate from `queryConfig` so the tooltip formatter can look up label /
	 * fmt / colouring metadata without re-parsing the raw attribute.
	 */
	readonly tooltipFields: ProcessedTooltipField[];

	// Query is created and owned by the model
	readonly query: Query;

	// Processed column expressions
	readonly yProcessed: ProcessedColumnExpression;
	readonly seriesProcessed: ProcessedColumnExpression | null;
	readonly sizeProcessed: ProcessedColumnExpression | null;

	// Query config built from props and shared context
	readonly queryConfig: SQLQueryConfig | undefined;

	get fmt() {
		return this.resolvedFmt ?? this.axes[this.props.axis].options.fmt;
	}

	get axis() {
		return this.axes[this.props.axis];
	}

	constructor(
		readonly propsGetter: () => SeriesProps,
		readonly axes: Record<'y1' | 'y2', YAxisModel>,
		sharedContextGetter: () => SharedQueryContext,
		// Stable, non-reactive refs read OUTSIDE `sharedContext`. Anything that
		// participates in `metricCompiled`'s derivation must live here — otherwise
		// reading `.metricCompiled` from ComboChart's `inheritedX` pulls in the
		// entire reactive sharedContext, and sharedContext depends on `x`, and `x`
		// depends on `inheritedX` → cycle → stack overflow. That includes what the
		// variable processor needs (filterContexts, inlineQueries) since `metric=`
		// supports `{{ variable }}` interpolation (e.g. a dropdown of metric names).
		metricsCatalog: MetricsCatalog | undefined,
		dialect: SqlDialect,
		filterContexts: QueryDependencies['filterContexts'],
		inlineQueries: QueryDependencies['inlineQueries'],
		// This series' query, from the chart's comboChartSql.queries (see ComboChart).
		queryConfigGetter: () => SQLQueryConfig | undefined,
		chartCrossFilter?: CrossFilterBinding
	) {
		this.props = $derived(this.propsGetter());
		this.crossFilter = chartCrossFilter?.consumerOn(() => this.metricCompiled?.base);

		// Shared context is reactive - re-derives when parent's sharedQueryContext changes
		// This ensures query rebuilds when filters, date_range, where, etc. change
		this.sharedContext = $derived(sharedContextGetter());

		// Variable processor uses the STABLE refs passed to the constructor rather
		// than `sharedContext.queryDeps` — so `metric="{{ selected }}"` interpolates
		// correctly without hooking `metricCompiled` into sharedContext (which would
		// re-introduce the inheritedX cycle described above).
		this.#variableProcessor = $derived.by(() => {
			if (!filterContexts || !inlineQueries) return null;
			const validContexts = filterContexts.filter(
				(ctx): ctx is NonNullable<typeof ctx> => ctx !== undefined
			);
			if (validContexts.length === 0) return null;
			return new VariableProcessor(validContexts, inlineQueries);
		});

		// Create resolvers (same API as Model classes)
		this.#resolvers = $derived(createResolvers(this.#variableProcessor));

		// Stable constructor refs, not `sharedContext`: avoids a cycle with ComboChart's `inheritedX`.
		const env = $derived(
			componentSqlEnv({
				variableProcessor: this.#variableProcessor,
				dialect,
				metricsCatalog,
				projectSettings: undefined,
				filterContexts: filterContexts ?? [],
				inlineQueries
			})
		);
		const inputs = $derived(resolveSeriesSqlInputs(this.props, env));
		this.resolvedY = $derived(inputs.resolvedY);
		this.resolvedMetric = $derived(inputs.resolvedMetric);
		this.metricCompiled = $derived(inputs.metricCompiled);
		this.resolvedSeries = $derived(inputs.resolvedSeries);
		this.resolvedSize = $derived(inputs.resolvedSize);
		// In metric mode, fall back to the metric's declared `format` so an axis /
		// legend that inherits the series fmt still shows `usd` / `num0` etc.
		// without the author having to repeat it on the series child.
		this.resolvedFmt = $derived(
			this.#resolvers.resolveText(this.props.fmt) ??
				(this.metricCompiled
					? this.metricCompiled.columnFormats[this.metricCompiled.name]
					: undefined)
		);
		// Resolve nested object - resolveText handles recursive string processing
		this.resolvedDataLabels = $derived(this.#resolvers.resolveText(this.props.data_labels));
		this.resolvedTooltipFields = $derived(inputs.resolvedTooltipFields);
		this.tooltipFields = $derived(inputs.processedTooltipFields.fields);

		// Alias the metric aggregate by its raw name (so `order=`/`x_sort=`/refs
		// resolve); surface the humanized label via displayAlias, which the ECharts
		// series name reads — so the legend stays pretty without renaming the column.
		this.yProcessed = $derived.by(() => {
			const dialect = this.sharedContext.queryDeps.connection.dialect;
			const metric = this.metricCompiled;
			const value = metric?.valueExpression
				? `${metric.valueExpression} AS ${dialect.quoteAlias(metric.name)}`
				: (this.resolvedY ?? '');
			const processed = processColumnExpression({ value }, dialect);
			const label = metric?.displayLabel ?? this.props.yLabel;
			return label ? { ...processed, displayAlias: label } : processed;
		});

		this.seriesProcessed = $derived.by(() => {
			if (!this.resolvedSeries) return null;
			return processColumnExpression(
				{
					value: this.resolvedSeries
				},
				this.sharedContext.queryDeps.connection.dialect
			);
		});

		this.sizeProcessed = $derived.by(() => {
			if (!this.resolvedSize) return null;
			return processColumnExpression(
				{
					value: this.resolvedSize
				},
				this.sharedContext.queryDeps.connection.dialect
			);
		});

		this.queryConfig = $derived(queryConfigGetter());

		// Create Query instance - owned by the model
		// Note: queryDeps is captured once (stable for component lifetime)
		this.query = new Query(() => this.queryConfig, sharedContextGetter().queryDeps, {
			refreshInterval: () => sharedContextGetter().refreshInterval
		});
	}

	get yColumnName(): string {
		return this.yProcessed.alias;
	}

	get seriesColumnName(): string | undefined {
		return this.seriesProcessed?.alias;
	}

	get sizeColumnName(): string | undefined {
		return this.sizeProcessed?.alias;
	}

	/** Whether this series uses stacking */
	get isStacked(): boolean {
		return this.props.isStacked ?? false;
	}

	/** The chart type for this series */
	get type(): 'bar' | 'line' | 'scatter' {
		return this.props.type;
	}

	/** ECharts `series` options */
	getSeriesConfig = (options: {
		xColumnName: string;
		pointTitle?: string;
		seriesColors?: Record<string, string>;
		seriesOrder?: string[];
		treatAsCategoryAxis?: boolean;
		zIndex?: number;
		handleMissing?: HandleMissing;
		dateGrain?: DateGrain;
		xColumnType?: 'date' | 'number' | 'string';
		/** Sort by stack total for stacked charts with x_sort */
		sortByStackTotal?: 'asc' | 'desc';
		/** Color palette for the chart (used when no explicit series color is set) */
		colorPalette?: string[];
		/** Starting index for color palette assignment (based on series position in chart) */
		colorPaletteStartIndex?: number;
	}): SeriesOption[] => {
		// Get data from this series' own query
		const data = this.query?.result?.rows ?? [];
		const isPercentageStack = this.props.percentageStack ?? false;

		// Calculate min/max early so it can be used for stack total formatting
		let minMax: { min: number | null; max: number | null };
		if (this.props.getYMinMax) {
			minMax = this.props.getYMinMax(data, options.xColumnName, this.yColumnName);
		} else {
			minMax = getMinMax(data, this.yColumnName);
		}

		const seriesConfigOptions: SeriesConfigOptions = {
			data,
			type: this.props.type,
			x: options.xColumnName,
			y: this.yColumnName,
			series: this.seriesColumnName,
			size: this.sizeColumnName,
			pointTitle: options.pointTitle,
			seriesColors: options.seriesColors,
			seriesOrder: options.seriesOrder,
			treatAsCategoryAxis: options.treatAsCategoryAxis,
			handleMissing: options.handleMissing,
			dateGrain: options.dateGrain,
			xColumnType: options.xColumnType,
			stackId: this.props.stackId,
			// Sort by stack total when stacked and x_sort is asc/desc
			sortByStackTotal:
				this.props.isStacked && options.sortByStackTotal ? options.sortByStackTotal : undefined,
			tooltipFields: this.tooltipFields
		};

		const baseSeriesConfig = generateSeriesConfig(seriesConfigOptions);

		// Apply percentage transformation for 100% stacked charts
		const seriesConfig: PercentageSeriesOption[] = isPercentageStack
			? transformToPercentageStack(baseSeriesConfig)
			: baseSeriesConfig;

		// For percentage stacking, use fixed 0-1 range for formatting (SSF % format displays as 0%-100%)
		const percentageMinMax = { min: 0, max: 1 };
		const language = this.sharedContext.language;

		return seriesConfig.map((c, seriesIndex) => {
			// Assign color from palette if no explicit color is set
			// This ensures transformSeriesOptions (e.g., for gradient areas) can access the color
			if (!c.color && options.colorPalette && options.colorPalette.length > 0) {
				const paletteIndex =
					((options.colorPaletteStartIndex ?? 0) + seriesIndex) % options.colorPalette.length;
				c.color = options.colorPalette[paletteIndex];
			}

			this.props.transformSeriesOptions?.(c);

			const allSeries = Object.values(this.axes).flatMap((axis) => axis.series);
			const totalSeries = allSeries.length;

			// Check if we have mixed series types (e.g., scatter + line/bar/area)
			// If so, use 'axis' trigger for consistency across all series
			const seriesTypes = new Set(allSeries.map((s) => s.props.type));
			const hasMixedTypes = seriesTypes.size > 1;
			const tooltipTrigger = hasMixedTypes ? 'axis' : (c.tooltip?.trigger ?? 'axis');

			let name: OptionName | undefined = this.yProcessed.displayAlias;

			if (typeof c.name !== 'undefined') {
				if (totalSeries > 1) {
					name = `${c.name} - ${name}`;
				} else {
					name = c.name;
				}
			}

			// Create tooltip valueFormatter based on whether we're doing percentage stacking
			const tooltipValueFormatter = isPercentageStack
				? (value: unknown, dataIndex: number) => {
						// Get the x-value from the data to look up the original value
						const dataArray = (c as PercentageSeriesOption).data as unknown[][];
						const xValue = dataArray?.[dataIndex]?.[0];
						const originalValue =
							typeof xValue === 'string' || typeof xValue === 'number' || xValue instanceof Date
								? getOriginalValue(c, xValue)
								: undefined;

						// Format percentage
						const percentStr = formatValue(
							value,
							'0.0%',
							value?.toString(),
							percentageMinMax,
							undefined,
							undefined,
							undefined,
							language
						);

						// Format original value if available
						if (originalValue !== undefined) {
							const originalStr = formatValue(
								originalValue,
								this.fmt,
								originalValue.toString(),
								minMax,
								undefined,
								undefined,
								undefined,
								language
							);
							return `${percentStr} (${originalStr})`;
						}
						return percentStr;
					}
				: (value: unknown) =>
						formatValue(
							value,
							this.fmt,
							value?.toString(),
							minMax,
							undefined,
							undefined,
							undefined,
							language
						);

			// Create data label formatter based on percentage stacking mode
			const dataLabels = this.resolvedDataLabels;
			const hasDataLabels = Boolean(dataLabels.position);
			const labelFormatter = isPercentageStack
				? (params: { value?: unknown[] }) => {
						const value = Array.isArray(params.value) ? params.value : params.value;
						const yValue = value?.[1];
						// For percentage stacking, show percentage in labels
						return formatValue(
							yValue,
							dataLabels.fmt ?? '0%',
							yValue?.toString(),
							percentageMinMax,
							undefined,
							undefined,
							undefined,
							language
						);
					}
				: (params: { value?: unknown[] }) => {
						const value = Array.isArray(params.value) ? params.value : params.value;
						const yValue = value?.[1];
						return formatValue(
							yValue,
							dataLabels.fmt ?? this.fmt,
							yValue?.toString(),
							minMax,
							undefined,
							undefined,
							undefined,
							language
						);
					};

			// Per-series echarts_options was applied inside the series component's
			// transformSeriesOptions BEFORE this point, so `c.label` / `c.tooltip`
			// may already contain user overrides (e.g. { label: { show: true } }).
			// If we set those same keys to concrete values here and merge them in
			// after `c`, our concrete values silently clobber the user override —
			// e.g. `label.show = hasDataLabels` (always a boolean, never undefined)
			// would overwrite the user's `label.show = true`.
			//
			// Fix: use nullish coalescing on every key so the user's override wins
			// when they set one, and Studio's data_labels-driven value only fills
			// in undefined slots. The Studio `formatter` / `valueFormatter` are
			// treated the same way — a user CAN provide an ECharts formatter
			// template string (e.g. "{c}") via echarts_options; if they do,
			// respect it. Function values still can't come through the declarative
			// path, so the fmt: format code chain remains the sensible default.
			const cLabel = (c as { label?: Record<string, unknown> }).label ?? {};
			const cTooltip = (c as { tooltip?: Record<string, unknown> }).tooltip ?? {};
			const cLabelLayout = (c as { labelLayout?: Record<string, unknown> }).labelLayout ?? {};

			const merged = merge({}, c, <SeriesOption>{
				name,
				yAxisIndex: this.props.axis === 'y2' ? 1 : 0,
				z: options.zIndex,
				label: {
					show: cLabel.show ?? hasDataLabels,
					fontSize: cLabel.fontSize ?? dataLabels.size,
					color: cLabel.color ?? dataLabels.color,
					textBorderColor: cLabel.textBorderColor ?? dataLabels.border_color,
					textBorderWidth: cLabel.textBorderWidth ?? (dataLabels.border_color ? 2 : undefined),
					position: cLabel.position ?? dataLabels.position,
					distance: cLabel.distance ?? dataLabels.distance,
					rotate: cLabel.rotate ?? dataLabels.rotate,
					formatter: cLabel.formatter ?? labelFormatter
				},
				labelLayout: {
					hideOverlap: cLabelLayout.hideOverlap ?? !dataLabels.show_overlap
				},
				tooltip: {
					trigger: cTooltip.trigger ?? tooltipTrigger,
					valueFormatter: cTooltip.valueFormatter ?? tooltipValueFormatter
				}
			});
			const sourceRows =
				getSeriesSourceRows(c) ?? getSeriesSourceRows(baseSeriesConfig[seriesIndex]);
			if (sourceRows) setSeriesSourceRows(merged, sourceRows);
			return merged;
		});
	};

	getEChartsType = (columns: Column[]): EChartsAxisType | undefined => {
		const jsType = columns.find((c) => c.name === this.yColumnName)?.jsType;
		return getEchartsType(jsType);
	};
}
