<script lang="ts">
	import type { EChartsOption, SeriesOption } from 'echarts';
	import ECharts from '../../echarts/ECharts.svelte';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import SamplingIndicator from '../../../common/SamplingIndicator.svelte';
	import { schema } from './schema';
	import merge from 'lodash/merge';
	import type { DataPoint, UserComponentProps } from '../../../types';
	import ComponentTitle from '../../../common/ComponentTitle.svelte';
	import type { ECharts as EChartsInstance } from 'echarts';
	import CustomLegend from '../../echarts/CustomLegend.svelte';
	import { cn } from '../../../../shadcn/utils';
	import { getDefaultConnection } from '../../../../QueryService.context';
	import { processColumnExpression } from '../../../common/sql-expression-utils';
	import { getRepeatContext } from '../../repeat/repeat-context';
	import { setComboChartContext } from './combo-chart-context';
	import { YAxisModel } from './YAxisModel.svelte';
	import { XAxisModel } from './XAxisModel.svelte';
	import {
		TWO_TIER_LABEL_EXTRA_GRID_BOTTOM_PX,
		DATA_ZOOM_SLIDER_EXTRA_GRID_BOTTOM_PX
	} from './constants';
	import { hasBottomSliderDataZoom, authorPinnedGridBottom } from './data-zoom-layout';
	import { SeriesModel } from './series/SeriesModel.svelte';
	import {
		shouldDisplayTooltipParam,
		tooltipFormatterArgSchema
	} from './tooltipFormatterParams.schema';
	import type { ReferenceModel } from './references/types';
	import { ReferenceLineStaticModel } from './references/reference_line/ReferenceLineStaticModel.svelte';
	import { ReferenceAreaStaticModel } from './references/reference_area/ReferenceAreaStaticModel.svelte';
	import { ReferencePointStaticModel } from './references/reference_point/ReferencePointStaticModel.svelte';
	import { createChildErrorRegistry } from '../child-error-registry.svelte';
	import { getPageFiltersContext } from '../../../../page-filters-context';
	import { getInlineQueriesContext } from '../../../common/inline-queries';
	import { createResolvers } from '../../../common/use-variable-processing';
	import { VariableProcessor } from '../../../../filter-variables/VariableProcessor';
	import { getProjectSettingsContext } from '../../../../project-settings.context';
	import { getLocaleContext } from '../../../../locale/locale.context.svelte';
	import { getAutoRefreshContext } from '../../../../auto-refresh.context.svelte';
	import { getDefaultFormatForDateGrain } from '../../../common/date-options';
	import { getElevatedChartTooltipCss } from '../../../common/chart-tooltip-elevation';
	import { logger } from '../../../../shims/logger';
	import {
		getSeriesTypeMarker,
		getRenderedSeriesColor,
		type LineStyleType,
		type SeriesColorValue
	} from '../../echarts/series-marker';
	import { getComponentWrapperContext } from '../../../common/component-wrapper-context';
	import { getQueryInfoContext } from '../../../../query-info-context.svelte';
	import { downloadAsExcel, getExcelExportNames } from '../../../../shims/data-export';
	import { browser } from '../../../../shims/env';
	import { mergeSeriesData, type SeriesDataInput } from './merge-series-data';
	import { applyLineMarkerVisibility } from './series/seriesConfig';
	import { getThemeContext } from '../../../../theme/theme.context.svelte';
	import { colorPalettes as defaultColorPalettes } from '../../echarts/echarts-themes';
	import { mode } from 'mode-watcher';
	import { escapeHtml, renderTooltipExtras } from '../../../common/tooltip-fields';
	import {
		sanitizeEchartsOptions,
		sanitizeEchartsSeriesOption
	} from '../../../common/echarts-options-attributes';
	import { getMetricsCatalogContext } from '../../../../metrics/metrics-catalog';
	import {
		createCrossFilterBinding,
		isMultiSelectEvent,
		withCrossFilter,
		type CrossFilterRangeInput
	} from '../../../../cross-filter/cross-filter-binding.svelte';
	import { getSeriesSourceRows, isPlaceholderRow } from './series/series-source-rows';
	import {
		applyCrossFilterHighlight,
		continuousAxisValue,
		crossFilterLineVisualMaps,
		fadeCrossFilterHighlight,
		timeAxisWallClock
	} from '../../echarts/cross-filter-highlight';
	import type { VisualMapComponentOption } from 'echarts/components';
	import {
		activateCrossFilterBrush,
		showBrushWindow,
		type BrushWindow,
		crossFilterBrushOptions,
		holdTouchesUntilBrushIntent,
		rowsInBrush,
		tupleItemAxisValue
	} from '../../echarts/cross-filter-brush';
	import type { BrushArea, BrushEndParams } from '../../echarts/echarts.action';
	import type { BrushShape } from '../../echarts/cross-filter-brush';
	import { axisSpanOf, rangeWindowBounds } from '../../../../cross-filter/axis-span';
	import { brushSnapGrain } from '../../../../cross-filter/date-bucket';
	import { asTimeAxisGrain } from './x-axis-rules';
	import {
		compareScalars,
		normalizeCrossFilterScalar,
		type CrossFilterRange
	} from '../../../../cross-filter/cross-filter-values';
	import type { ECElementEvent } from 'echarts';
	import { componentSqlEnv, queryConfigForRole, stableQueries } from '../../../component-sql';
	import { comboChartSql, resolveComboChartSqlContext } from './sql';
	import type { SQLQueryConfig } from '../../../common/sql-options';

	export type ComboChartUserProps = UserComponentProps<typeof schema>;
	export type ComboChartInternalProps = {
		transformOptions?: (
			options: EChartsOption & {
				/** Use Series.transformSeriesOptions instead */
				series?: never;
			}
		) => void;
		tagName?: string;
		size?: string;
		size_fmt?: string;
	};

	export type ComboChartProps = ComboChartUserProps & ComboChartInternalProps;

	const props: ComboChartProps = $props();
	const children = $derived(props.children);
	// Raises this chart's tooltip above the floating chat pane when rendered
	// inside it; '' (ECharts default) everywhere else.
	const elevatedTooltipCss = getElevatedChartTooltipCss();
	// Note: tableName, x, series, size are resolved via resolvers after variableProcessor is created
	const x_sort = $derived(props.x_sort);

	const legend = $derived(props.legend ?? true);
	const legend_location = $derived(props.legend_location ?? 'top');
	const series_order = $derived(props.series_order);
	const transformOptions = $derived(props.transformOptions);
	// Note: tagName is passed from parent charts (e.g., BarChart) but query registration
	// is now handled by individual series children, so this is unused at the ComboChart level
	const _tagName = $derived(props.tagName ?? 'combo_chart');
	const height = $derived(props.height);
	let xAxisExtraHeight = $state(0);
	// Note: x_axis_options, y_axis_options, y2_axis_options will be resolved after variableProcessor is created
	const color_palette = $derived(props.chart_options?.color_palette);
	const series_colors = $derived(props.chart_options?.series_colors);
	const zoom = $derived(props.chart_options?.zoom);
	// Default top padding provides space for data labels at top of chart
	const topPadding = $derived(props.chart_options?.top_padding ?? 5);
	const handle_missing = $derived(props.handle_missing ?? 'connect');
	const ZOOM_CLICK_THRESHOLD_PX = 5;
	const DEFAULT_CHART_MIN_HEIGHT_PX = 215;

	const toolbox = $derived.by(() => {
		if (!zoomActive) return undefined;

		return {
			feature: {
				dataZoom: {
					show: true,
					icon: {
						// Workaround to hide toolbox icons
						zoom: '-',
						back: '-'
					}
				}
			}
		};
	});

	// Note: Query is now handled by individual series children, not by ComboChart

	const xAxisModel = new XAxisModel(
		() => ({
			...x_axis_options,
			fmt: effectiveXFmt,
			x: xProcessed?.alias ?? x ?? '',
			date_grain,
			firstDayOfWeek: projectSettings.first_day_of_week,
			dateLocale: localeContext.dateLocale,
			language: localeContext.language
		}),
		() => yAxes,
		() => elevatedTooltipCss
	);

	const y1AxisModel = new YAxisModel(
		'y1',
		() => ({ ...y_axis_options, fmt: y_fmt, language: localeContext.language }),
		() => xProcessed?.alias
	);

	const y2AxisModel = new YAxisModel(
		'y2',
		() => ({ ...y2_axis_options, fmt: y2_fmt, language: localeContext.language }),
		() => xProcessed?.alias
	);

	const yAxes = $derived({ y1: y1AxisModel, y2: y2AxisModel } as const);

	// Two-tier month labels ("Jul" over "2019") need an extra label line in the
	// bottom gutter. grid.bottom already budgets it — but inside a fixed
	// container that budget would shave the same pixels off the PLOT. Growing
	// the container by the identical constant keeps the plot area the height
	// the user asked for; the label block absorbs the growth. Same contract as
	// xAxisExtraHeight for rotated category labels, but resolvable
	// synchronously (two-tier is known from the data, not from layout passes).
	const twoTierExtraHeight = $derived(
		xAxisModel.hasTwoTierLabels ? TWO_TIER_LABEL_EXTRA_GRID_BOTTOM_PX : 0
	);

	// A bottom slider `dataZoom` (added via raw `echarts_options`) sits in the
	// same footer as the x-axis labels. Our computed `grid.bottom` only budgets
	// labels/title, so the slider overlaps them — worst with two-tier month/year
	// labels. Reserve the slider's footprint below the labels, BUT only when the
	// author hasn't pinned `grid.bottom` themselves: a hand-tuned grid means they
	// own the layout (raw `echarts_options` is an escape hatch), so we defer.
	const hasUnbudgetedBottomSlider = $derived.by(() => {
		if (authorPinnedGridBottom(props.echarts_options)) return false;
		return hasBottomSliderDataZoom(props.echarts_options);
	});

	const sliderExtraHeight = $derived(
		hasUnbudgetedBottomSlider ? DATA_ZOOM_SLIDER_EXTRA_GRID_BOTTOM_PX : 0
	);

	const references: ReferenceModel[] = $state([]);
	const referencesSeries: SeriesOption[] = $derived(
		references.map((reference) => reference.series)
	);

	// Track series in order they're added
	let seriesInOrder: SeriesModel[] = $state([]);

	// Get context providers needed for variable interpolation and xProcessed
	const connection = getDefaultConnection();
	const repeatFilters = getRepeatContext()?.filters;
	const pageFilters = getPageFiltersContext();
	const autoRefreshCtx = getAutoRefreshContext();
	const inlineQueries = getInlineQueriesContext();
	const getProjectSettings = getProjectSettingsContext();
	const projectSettings = $derived(getProjectSettings());
	const localeContext = getLocaleContext();
	const themeContext = getThemeContext();

	// Effective color palette: use custom if provided, otherwise theme default, with fallback to built-in palettes
	// This is used for gradient fills and other features that need to know the actual colors
	const effectiveColorPalette = $derived.by(() => {
		// Priority: 1) custom color_palette, 2) theme's default palette, 3) built-in fallback
		if (color_palette && color_palette.length > 0) return color_palette;
		const themePalette = themeContext.activeTheme.colorPalettes.default;
		if (themePalette && themePalette.length > 0) return themePalette;
		// Fallback to built-in palette based on current mode
		return defaultColorPalettes[mode.current ?? 'light'] ?? defaultColorPalettes.light;
	});

	// Get component wrapper context for custom export handler and component ID for query registration
	const { setCustomExportHandler, getComponentId, setError } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();

	// Variable processor for interpolating variables in props
	const variableProcessor = $derived.by(() => {
		if (!inlineQueries) return null;
		const filterContexts = [repeatFilters, pageFilters].filter(
			(ctx): ctx is NonNullable<typeof ctx> => ctx !== undefined
		);
		if (filterContexts.length === 0) return null;
		return new VariableProcessor(filterContexts, inlineQueries);
	});

	// Create resolvers (same API as Model classes)
	const { resolveText, resolveColumn } = $derived(createResolvers(variableProcessor));

	// Resolve axis options (nested objects)
	// Note: booleans/numbers inside are resolved as strings by resolveText,
	// the Models handle coercion via coerceBoolean/coerceNumber helpers
	const x_axis_options = $derived(resolveText(props.x_axis_options));
	const y_axis_options = $derived(resolveText(props.y_axis_options));
	const y2_axis_options = $derived(resolveText(props.y2_axis_options));

	// Provides the metric catalog to child series so `{% line metric="..." /%}`
	// resolves its own base + aggregate independently of the combo_chart's `data=`.
	const metricsCatalog = getMetricsCatalogContext();

	const env = $derived(
		componentSqlEnv({
			variableProcessor: variableProcessor,
			dialect: connection.dialect,
			metricsCatalog,
			projectSettings: getProjectSettings(),
			filterContexts: [repeatFilters, pageFilters],
			inlineQueries
		})
	);
	const sqlContext = $derived(
		resolveComboChartSqlContext(
			props,
			env,
			seriesInOrder.map((series) => series.metricCompiled)
		)
	);
	// Every series' query, in the order the children registered (see comboChartSql).
	const keepSeriesQueries = stableQueries<SQLQueryConfig>();
	const seriesQueries = $derived(
		keepSeriesQueries(
			comboChartSql.queries(
				{
					...props,
					// A metric series consumes selections against its own base (see SeriesModel); a raw one shares the chart's.
					seriesTags: seriesInOrder.map((series) => ({
						...series.props,
						filters: withCrossFilter(
							props.filters,
							series.metricCompiled ? series.crossFilter : crossFilter
						)
					}))
				},
				env,
				undefined
			)
		)
	);
	const x = $derived(sqlContext.x);
	const series = $derived(resolveColumn(props.series));
	const _size = $derived(resolveColumn(props.size));
	const point_title = $derived(sqlContext.point_title);
	const x_fmt = $derived(resolveText(props.x_fmt));
	const y_fmt = $derived(resolveText(props.y_fmt));
	const y2_fmt = $derived(resolveText(props.y2_fmt));
	const size_fmt = $derived(resolveText(props.size_fmt));
	const date_grain = $derived(sqlContext.dateGrain);

	// Local processed columns for ComboChart's own UI needs (xAxisModel, export handler).
	// Children consume raw attrs via sharedQueryContext and call buildChartSQLConfig themselves.
	const xProcessed = $derived.by(() => {
		if (!x) return null;
		return processColumnExpression(
			{
				value: x,
				dateGrain: date_grain,
				firstDayOfWeek: projectSettings.first_day_of_week
			},
			connection.dialect
		);
	});
	const pointTitleProcessed = $derived.by(() => {
		if (!point_title) return null;
		return processColumnExpression({ value: point_title }, connection.dialect);
	});
	const pointTitleColumn = $derived(pointTitleProcessed?.alias);
	const sizeProcessed = $derived.by(() => {
		if (!_size) return null;
		return processColumnExpression({ value: _size }, connection.dialect);
	});
	const xColumnName = $derived(xProcessed?.alias);
	const seriesProcessed = $derived.by(() => {
		if (!series) return null;
		return processColumnExpression({ value: series }, connection.dialect);
	});

	// A scatter of raw (un-aggregated) values plots one row per point, so a
	// point is (x, y) and a dragged box is an x range and a y range. Aggregated
	// y values can't be filtered on (no WHERE on a SUM), so those charts brush x only.
	const boxY = $derived.by(() => {
		if (seriesInOrder.length === 0) return undefined;
		if (!seriesInOrder.every((s) => s.type === 'scatter' && s.props.axis !== 'y2'))
			return undefined;
		const first = seriesInOrder[0].yProcessed;
		if (first.hasAgg) return undefined;
		if (!seriesInOrder.every((s) => s.yProcessed.alias === first.alias && !s.yProcessed.hasAgg))
			return undefined;
		return first;
	});

	// A mark is (x) on a single-series chart, (x, series) when a series column
	// splits it, and (x, y[, series]) on a raw scatter, so a stacked segment or
	// grouped bar filters on both and a scatter point is one row.
	const crossFilter = createCrossFilterBinding({
		enabled: () => props.cross_filter,
		selectColumns: () => props.cross_filter_columns,
		data: () => sqlContext.tableExpressionName,
		connection: () => connection,
		columns: () => {
			if (!xProcessed) return [];
			const columns = [{ alias: xProcessed.alias, sql: xProcessed.sqlWithoutAlias }];
			if (boxY) columns.push({ alias: boxY.alias, sql: boxY.sqlWithoutAlias });
			if (seriesProcessed)
				columns.push({ alias: seriesProcessed.alias, sql: seriesProcessed.sqlWithoutAlias });
			return columns;
		},
		// A year axis is categorical, so its grain comes from the attribute, or a chip reads `Jan 1, 2021`
		grain: () => xAxisModel.timeAxisGrain ?? asTimeAxisGrain(date_grain),
		resultColumns: () => seriesInOrder.flatMap((s) => s.query?.result?.columns ?? [])
	});
	$effect(() => crossFilter.register());

	function markValues(params: ECElementEvent): Record<string, unknown> | undefined {
		const rows = getSeriesSourceRows(seriesOptions[params.seriesIndex ?? -1]);
		const row = rows?.[params.dataIndex];
		return row && xColumnName ? (row as Record<string, unknown>) : undefined;
	}

	// Every real row behind the chart's data series, for turning a brushed range
	// or a category into marks.
	const allRows = () =>
		seriesOptions.flatMap(
			(s) =>
				(getSeriesSourceRows(s) ?? []).filter((row) => !isPlaceholderRow(row)) as Record<
					string,
					unknown
				>[]
		);

	function handleSeriesClick(params: ECElementEvent) {
		if (!crossFilter.canSelect) return;
		const multi = isMultiSelectEvent(params.event?.event);
		const values = markValues(params);
		if (values) {
			if (multi && extendRangeTo(values)) return;
			crossFilter.toggle(values, { multi, rows: allRows });
			return;
		}
		// The body of a line (no dataIndex) stands for its whole series, as in
		// Power BI; on a single-series chart there is nothing narrower to select.
		if (params.dataIndex === undefined && seriesProcessed) {
			const first = getSeriesSourceRows(seriesOptions[params.seriesIndex ?? -1])?.[0];
			if (first)
				crossFilter.toggle(first as Record<string, unknown>, {
					multi,
					columns: [seriesProcessed.alias],
					rows: allRows
				});
		}
	}

	// Clicking a category label selects the whole category across every series
	// (Power BI / Tableau header click) — the only one-click way to pick a
	// stacked or grouped bar as a whole.
	function handleAxisClick(params: ECElementEvent) {
		if (!crossFilter.canSelect || !xColumnName || continuousX) return;
		if (params.componentType !== 'xAxis') return;
		const label = String(params.value);
		const row = allRows().find((r) => String(r[xColumnName]) === label);
		if (!row) return;
		crossFilter.toggle(row, {
			multi: isMultiSelectEvent(params.event?.event),
			columns: [xColumnName],
			rows: allRows
		});
	}

	// Legend click selects the series across every x (Power BI / Tableau legend click).
	const seriesAlias = $derived(seriesProcessed?.alias);
	// An entry is the ECharts series name, `<series value> - <measure>` once there are several measures.
	function legendRows(name: string): Record<string, unknown>[] {
		const option = seriesOptions.find((s) => s.name === name);
		const rows = (getSeriesSourceRows(option) ?? []).filter((row) => !isPlaceholderRow(row));
		if (rows.length > 0) return rows as Record<string, unknown>[];
		return seriesAlias ? allRows().filter((r) => String(r[seriesAlias]) === name) : [];
	}
	const legendSelect = $derived(
		crossFilter.canSelect && seriesAlias
			? (name: string, event: MouseEvent) => {
					const row = legendRows(name)[0];
					if (row)
						crossFilter.toggle(row, {
							multi: isMultiSelectEvent(event),
							columns: [seriesAlias],
							rows: allRows
						});
				}
			: undefined
	);
	const legendIsSelected = (name: string) =>
		seriesAlias !== undefined && legendRows(name).some((r) => crossFilter.isSelected(r));

	// Clicking empty plot clears this chart's own selection (Tableau / Power BI).
	function handleBlankClick() {
		if (crossFilter.hasPeerSelection) crossFilter.clear();
	}

	// Drag-to-select on a continuous x axis; it replaces drag-to-zoom while this
	// chart can make selections. Category axes stay click / modifier-click only.
	const continuousX = $derived.by(
		() => xAxisOptions.type === 'time' || xAxisOptions.type === 'value'
	);
	const brushSelect = $derived(crossFilter.canSelect && continuousX);
	// Reads the query rows, not `seriesOptions`: the series' highlight depends on this grain.
	const brushGrain = $derived(
		brushSelect && xColumnName
			? brushSnapGrain(
					seriesInOrder.flatMap((s) =>
						(s.query?.result?.rows ?? []).map((row) => row[xColumnName])
					),
					xAxisModel.timeAxisGrain,
					asTimeAxisGrain(date_grain) !== undefined
				)
			: undefined
	);
	// Scatter plots of raw values take a box; everything else a horizontal span.
	const brushShape = $derived<BrushShape>(boxY ? 'rect' : 'x');
	const zoomActive = $derived(Boolean(zoom) && !brushSelect);
	// `connect_group` relays brushEnd to every linked chart; only the chart that
	// took the mousedown owns the gesture.
	let brushArmed = false;

	/**
	 * A brush becomes a range on `x` spanning the covered marks — snapped to
	 * whole date buckets when the chart has a grain, so a peer on raw timestamps
	 * keeps every row inside the last bucket.
	 */
	function handleBrushEnd(params: BrushEndParams) {
		if (!brushArmed) {
			// A linked chart's gesture was drawn here too while it lasted; put this chart's own window back.
			if (chart && brushSelect) showBrushWindow(chart, brushWindow);
			return;
		}
		brushArmed = false;
		if (!chart || !brushSelect || !xColumnName) return;
		const area = params.areas[0];
		if (!area) return;

		// A box on a scatter means exactly what was drawn: the two ranges are its
		// edges, it stays where the user put it (no re-snapping to points), and a
		// box over empty space is an empty selection rather than nothing.
		if (area.brushType === 'rect' && boxY) {
			selectBox(area);
			return;
		}

		const covered = rowsInBrush(
			chart,
			seriesOptions,
			getSeriesSourceRows,
			area,
			(item, _row, axis) => tupleItemAxisValue(item, axis)
		) as Record<string, unknown>[];
		if (covered.length === 0) {
			crossFilter.clear();
			return;
		}
		selectSpans(covered);
		// Replace the raw drag with the snapped window even when the selection didn't change.
		showBrushWindow(chart, brushWindow);
	}

	// The selected range as a brush window on this chart's axes — shown here and
	// on every peer chart on the same field, and kept after the gesture so it can
	// be dragged or resized.
	const brushWindow = $derived.by((): BrushWindow | undefined => {
		if (!brushSelect || !xColumnName) return undefined;
		const axisType = xAxisOptions.type === 'time' ? 'time' : 'value';
		const bounds = (range: CrossFilterRange | undefined, type: 'time' | 'value') =>
			range ? rangeWindowBounds(range, brushGrain, (v) => continuousAxisValue(v, type)) : undefined;
		const x = bounds(crossFilter.peerRanges.get(xColumnName), axisType);
		const y = boxY ? bounds(crossFilter.peerRanges.get(boxY.alias), 'value') : undefined;
		if (!x && !y) return undefined;
		return { x, y };
	});
	$effect(() => {
		if (chart && brushSelect) showBrushWindow(chart, brushWindow);
	});
	$effect(() => {
		if (chart && brushSelect) return holdTouchesUntilBrushIntent(chart);
	});

	// One start/end span per brushed axis over these marks — the brush result,
	// and what a modifier-click after a brush grows, so the selection never
	// becomes a list of marks.
	function selectSpans(rows: readonly Record<string, unknown>[]) {
		if (!xColumnName) return;
		const xSpan = axisSpanOf(
			rows.map((row) => row[xColumnName]),
			brushGrain
		);
		if (!xSpan) return;
		const ranges: CrossFilterRangeInput[] = [{ ...xSpan }];
		if (boxY) {
			const ySpan = axisSpanOf(
				rows.map((row) => row[boxY.alias]),
				undefined
			);
			if (ySpan) ranges.push({ column: boxY.alias, ...ySpan });
		}
		crossFilter.selectRanges(ranges);
	}

	function selectBox(area: BrushArea) {
		if (!xColumnName || !boxY) return;
		const [xs, ys] = (area.coordRange ?? []) as [number[], number[]];
		if (!Array.isArray(xs) || !Array.isArray(ys) || xs.length < 2 || ys.length < 2) return;
		const axisType = xAxisOptions.type === 'time' ? 'time' : 'value';
		const [x0, x1] = [Math.min(xs[0], xs[1]), Math.max(xs[0], xs[1])];
		const [y0, y1] = [Math.min(ys[0], ys[1]), Math.max(ys[0], ys[1])];
		// A perfectly straight drag draws a line, not a box; nothing can sit on it.
		if (x0 === x1 || y0 === y1) {
			if (chart) showBrushWindow(chart, brushWindow);
			return;
		}
		// Drag edges land on arbitrary fractions; round to 1% of the box so the
		// chips read "279 – 879", not "279.069767442 – 879.069767442".
		const bound = (v: number, lo: number, hi: number, type: 'time' | 'value') => {
			if (type === 'time') return timeAxisWallClock(v);
			const step = Math.pow(10, Math.floor(Math.log10(Math.max(hi - lo, Number.EPSILON))) - 2);
			return Number((Math.round(v / step) * step).toPrecision(12));
		};
		crossFilter.selectRanges([
			{ from: bound(x0, x0, x1, axisType), to: bound(x1, x0, x1, axisType) },
			{ column: boxY.alias, from: bound(y0, y0, y1, 'value'), to: bound(y1, y0, y1, 'value') }
		]);
	}

	/** Modifier-click while a brushed range is active: stretch the range (or box) to reach the mark. */
	function extendRangeTo(values: Record<string, unknown>): boolean {
		if (!xColumnName || !crossFilter.peerRange) return false;
		if (crossFilter.isSelected(values)) return true;
		const yRange = boxY ? crossFilter.peerRanges.get(boxY.alias) : undefined;
		if (boxY && yRange) {
			// A box grows just enough to reach the point; its other edges stay put.
			const grow = (range: { from: unknown; to: unknown }, v: unknown) => {
				const [lo, hi, p] = [range.from, range.to, normalizeCrossFilterScalar(v)];
				if (typeof p !== 'number' && typeof p !== 'string') return undefined;
				return {
					from: compareScalars(p, lo as string | number) < 0 ? p : lo,
					to: compareScalars(p, hi as string | number) > 0 ? p : hi
				};
			};
			const x = grow(crossFilter.peerRange, values[xColumnName]);
			const y = grow(yRange, values[boxY.alias]);
			if (!x || !y) return false;
			crossFilter.selectRanges([{ ...x }, { column: boxY.alias, ...y }]);
			return true;
		}
		const inRange = allRows().filter((row) => crossFilter.isSelected(row));
		selectSpans([...inRange, values]);
		return true;
	}

	const activateBrush = (c: EChartsInstance) => activateCrossFilterBrush(c, brushShape);
	const afterOptionsApplied = (c: EChartsInstance) => {
		if (brushSelect) {
			activateBrush(c);
			showBrushWindow(c, brushWindow);
		}
		if (crossFilter.active) fadeCrossFilterHighlight(c);
	};

	// Raw shared context that children (SeriesModels) forward to buildChartSQLConfig
	const sharedQueryContext = $derived.by(() => {
		return {
			...sqlContext,
			queryDeps: {
				connection,
				filterContexts: [repeatFilters, pageFilters],
				inlineQueries,
				projectSettings: getProjectSettingsContext(),
				defaultRefreshInterval: () => autoRefreshCtx?.intervalSeconds ?? 0,
				metricsCatalog
			},
			refreshInterval: props.refresh_interval,
			language: localeContext.language
		};
	});

	// Error getters registered by children that own queries (dynamic references)
	const childErrors = createChildErrorRegistry();

	setComboChartContext({
		getSharedQueryContext: () => sharedQueryContext,
		addSeries: (propsGetter) => {
			const series: SeriesModel = new SeriesModel(
				propsGetter,
				yAxes,
				() => sharedQueryContext,
				metricsCatalog,
				connection.dialect,
				[repeatFilters, pageFilters],
				inlineQueries,
				() => queryConfigForRole(seriesQueries, `series:${seriesInOrder.indexOf(series)}`),
				crossFilter
			);
			Object.values(yAxes).forEach((axisModel) => axisModel.addSeries(series));

			seriesInOrder.push(series);

			const removeSeries = () => {
				series.crossFilter?.release();
				Object.values(yAxes).forEach((axisModel) => axisModel.removeSeries(series));

				const index = seriesInOrder.indexOf(series);
				if (index > -1) seriesInOrder.splice(index, 1);
			};

			return { series, removeSeries };
		},
		addReferenceLine: (propsGetter) => {
			const referenceLine = new ReferenceLineStaticModel(
				propsGetter,
				xAxisModel,
				y1AxisModel,
				() => localeContext.language
			);
			references.push(referenceLine);
			const removeReferenceLine = () => {
				references.splice(references.indexOf(referenceLine), 1);
			};
			return { referenceLine, removeReferenceLine };
		},
		addReferenceArea: (propsGetter) => {
			const referenceArea = new ReferenceAreaStaticModel(propsGetter);
			references.push(referenceArea);
			const removeReferenceArea = () => {
				references.splice(references.indexOf(referenceArea), 1);
			};
			return { referenceArea, removeReferenceArea };
		},
		addReferencePoint: (propsGetter) => {
			const referencePoint = new ReferencePointStaticModel(
				propsGetter,
				xAxisModel,
				y1AxisModel,
				() => localeContext.language
			);
			references.push(referencePoint);
			const removeReferencePoint = () => {
				references.splice(references.indexOf(referencePoint), 1);
			};
			return { referencePoint, removeReferencePoint };
		},
		registerChildError: (getError) => childErrors.register(getError),
		crossFilter
	});

	// === VARIABLE INTERPOLATION ===
	// Interpolated props (these support variables per schema)
	// Reactivity established automatically via filter.templateValues access
	const title = $derived(resolveText(props.title) ?? '');
	const subtitle = $derived(resolveText(props.subtitle) ?? '');
	const info = $derived(resolveText(props.info) ?? '');
	const info_link = $derived(resolveText(props.info_link) ?? '');
	const info_link_title = $derived(resolveText(props.info_link_title) ?? '');
	// Apply default format for grains that are treated as category axes
	const effectiveXFmt = $derived(
		x_fmt ??
			(date_grain &&
			[
				'month of year',
				'quarter of year',
				'day of week',
				'day of month',
				'week of year',
				'day of year',
				'year'
			].includes(date_grain)
				? getDefaultFormatForDateGrain(date_grain)
				: undefined)
	);

	// Note: Query registration is now handled by individual series children
	// Each series creates its own query and registers it with queryInfoContext

	// Convert series models to the format expected by mergeSeriesData
	const seriesDataInputs = $derived<SeriesDataInput[]>(
		seriesInOrder.map((series) => ({
			rows: series.query?.result?.rows ?? [],
			columns: series.query?.result?.columns ?? [],
			yColumnName: series.yColumnName,
			yDisplayName: series.yProcessed.displayAlias,
			seriesColumnName: series.seriesColumnName,
			fmt: series.props.fmt
		}))
	);

	// Custom export handler to aggregate data from all series
	const customExportHandler = $derived.by(() => {
		if (!browser) return undefined;

		return async ({ selections }: { selections: readonly string[] }) => {
			const xColumn = xColumnName;
			if (!xColumn) return;

			const result = mergeSeriesData(xColumn, seriesDataInputs);
			if (!result) return;

			const exportNames = getExcelExportNames({
				title,
				fallbackFilename: 'combo_chart_data',
				selections
			});

			await downloadAsExcel({
				...exportNames,
				data: result.rows,
				columns: result.columns
			});
		};
	});

	// Register custom export handler
	$effect(() => {
		setCustomExportHandler?.(customExportHandler);
		return () => setCustomExportHandler?.(undefined);
	});

	// Create a combined query-like object for page-level export functionality
	// This consolidates data from all series so the queryInfoMap has complete data
	const combinedQueryResult = $derived.by(() => {
		const xColumn = xColumnName;
		if (!xColumn || seriesInOrder.length === 0) return null;

		return mergeSeriesData(xColumn, seriesDataInputs);
	});

	// Combine SQL from all series for display in ComponentConsole
	const combinedSql = $derived.by(() => {
		const parts = seriesInOrder.flatMap((s) =>
			s.query?.sql ? [{ sql: s.query.sql, type: s.type, label: s.yProcessed.displayAlias }] : []
		);

		if (parts.length === 0) return undefined;
		if (parts.length === 1) return parts[0].sql;

		return parts
			.map((p, i) => `-- ${p.type}: ${p.label || `series ${i + 1}`}\n${p.sql.trimEnd()};`)
			.join('\n\n');
	});

	// Register the combined query with queryInfoContext for page-level export
	$effect(() => {
		if (!queryInfoContext || !combinedQueryResult) return;

		// Create a query-like object that satisfies the QueryInfo interface
		const combinedQuery = {
			result: combinedQueryResult,
			loading: loading,
			refreshing: refreshing,
			// Without it the wrapper would read a failed series as an empty cross-filter selection
			error: firstChildError,
			sql: combinedSql
		} as unknown as Parameters<typeof queryInfoContext.registerQuery>[2];

		return queryInfoContext.registerQuery(componentId, _tagName, combinedQuery, title);
	});

	// TODO: Client-side sorting with x_sort array will need to be reimplemented per-series
	// For now, array-based x_sort is not supported with per-series queries

	// Check if any series is loading (or child series haven't mounted yet)
	const loading: boolean = $derived(
		(Boolean(children) && seriesInOrder.length === 0) || seriesInOrder.some((s) => s.query?.loading)
	);

	// Children render in a hidden div, so failing child queries surface on the chart's wrapper
	const firstChildError = $derived(
		seriesInOrder.map((s) => s.query?.error).find(Boolean) ?? childErrors.firstError
	);
	$effect(() => {
		setError(firstChildError);
	});

	// Check if any series is doing a background refresh
	const refreshing: boolean = $derived(seriesInOrder.some((s) => s.query?.refreshing));

	// Check if any series is sampled
	const isSampled = $derived(seriesInOrder.some((s) => Boolean(s.query?.samplingForced)));

	// Get x column's JavaScript type from first available series query result for gap filling
	const xColumnType = $derived.by(() => {
		if (!xColumnName) return undefined;
		for (const s of seriesInOrder) {
			const columns = s.query?.result?.columns;
			if (columns) {
				const xCol = columns.find((c) => c.name === xColumnName);
				if (xCol?.jsType) {
					return xCol.jsType as 'date' | 'number' | 'string';
				}
			}
		}
		return undefined;
	});

	const chartMarginPx = 3;
	const xAxisFontSize = 12;

	// Detect if any bar or area series is stacked
	// Stacked charts require category axis + zero-fill for proper rendering
	const hasStackedSeries = $derived(
		seriesInOrder.some((s) => s.isStacked && (s.type === 'bar' || s.type === 'line'))
	);

	// Get base axis config, then override for stacking if needed
	const xAxisOptions = $derived.by(() => {
		const baseConfig = xAxisModel.axisConfig;

		// Only force category axis for stacked charts when it's NOT a time axis
		// Time axes should remain as 'time' to preserve proper date formatting and scaling
		const isTimeAxis = baseConfig.type === 'time';
		if (!hasStackedSeries || isTimeAxis) return baseConfig;

		// For stacked charts with non-time axes, force category axis type.
		// Drop the value-axis-only pieces: boundaryGap has different types for
		// value vs category axes, and the min/max fit-to-data callbacks receive
		// category INDEXES here — the integer-snapped pad then rounds up to a
		// whole extra index, appending a phantom empty slot (with a wrapped
		// label) after the last real category. Numeric-grain category axes
		// (day of month, …) read fine horizontally, so `withAutoXAxisLabelLayout`
		// thins their labels instead of rotating them (a stacked-by-default area
		// chart on "day of month" therefore stays clean, matching its line twin).
		const { boundaryGap: _, min: _min, max: _max, ...rest } = baseConfig;
		return {
			...rest,
			type: 'category' as const
		} as typeof baseConfig;
	});

	// For stacked charts on category axes: force zero-fill for stable stacks.
	// Time axes should keep the configured behavior to avoid collapsing fine-grained timestamps.
	const effectiveHandleMissing = $derived(
		hasStackedSeries && xAxisOptions.type === 'category' ? 'zero' : handle_missing
	);
	// Only treat as category axis if it's explicitly a category axis (not time axis overridden for stacking)
	const effectiveTreatAsCategoryAxis = $derived(xAxisOptions.type === 'category');

	// For stacked charts with x_sort='asc'/'desc', sort by stack total instead of x value
	const sortByStackTotal = $derived.by(() => {
		if (!hasStackedSeries) return undefined;
		if (x_sort === 'asc' || x_sort === 'desc') {
			return x_sort;
		}
		return undefined;
	});

	const seriesComputed = $derived.by(() => {
		if (!xColumnName) {
			return {
				options: [...referencesSeries],
				modelByIndex: [] as (SeriesModel | undefined)[],
				visualMaps: [] as VisualMapComponentOption[]
			};
		}

		// Track cumulative series count for color palette indexing
		// Each SeriesModel can produce multiple series configs (e.g., when using series column)
		let colorPaletteIndex = 0;

		// Parallel to the emitted ECharts series list — for each data-series
		// index, the SeriesModel that produced it. Used by the tooltip
		// formatter to look up tooltip_fields metadata for a hovered series.
		// Reference-series overlays occupy the tail and stay `undefined`.
		const modelByIndex: (SeriesModel | undefined)[] = [];

		const dataSeries = seriesInOrder.flatMap((series, _index) => {
			const configs = series.getSeriesConfig({
				xColumnName: xColumnName!,
				pointTitle: pointTitleColumn,
				seriesColors: series_colors,
				seriesOrder: series_order,
				treatAsCategoryAxis: effectiveTreatAsCategoryAxis,
				zIndex: 2 + colorPaletteIndex,
				handleMissing: effectiveHandleMissing,
				dateGrain: date_grain,
				xColumnType,
				sortByStackTotal,
				colorPalette: effectiveColorPalette,
				colorPaletteStartIndex: colorPaletteIndex
			});
			// Update index for next series based on how many configs were generated
			colorPaletteIndex += configs.length;
			for (let i = 0; i < configs.length; i++) modelByIndex.push(series);
			return configs;
		});

		// The theme's barRadius rounds every bar series; in a stack that rounds the
		// top of each segment. Keep the rounding only on the topmost segment (last
		// data series in stack order) and square off the segments beneath it.
		// Scoped to dataSeries so reference overlays never claim the top slot.
		if (themeContext.activeTheme.chart?.barRadius) {
			const lastByStack = new Map<string, SeriesOption>();
			for (const s of dataSeries) {
				if (s.type === 'bar' && typeof s.stack === 'string') lastByStack.set(s.stack, s);
			}
			for (const s of dataSeries) {
				if (s.type === 'bar' && typeof s.stack === 'string' && lastByStack.get(s.stack) !== s) {
					s.itemStyle = { ...s.itemStyle, borderRadius: [0, 0, 0, 0] };
				}
			}
		}

		// Apply chart-level echarts_series_options to every DATA series. Skip
		// references so reference_line/area/point overlays don't get clobbered
		// (preserves the guardrail OSS Evidence shipped with seriesOptions).
		const seriesOverrides = props.echarts_series_options
			? sanitizeEchartsSeriesOption(props.echarts_series_options)
			: undefined;
		for (const s of dataSeries) {
			if (seriesOverrides) merge(s, seriesOverrides);
			applyLineMarkerVisibility(s);
		}

		let visualMaps: VisualMapComponentOption[] = [];
		if (crossFilter.hasPeerSelection) {
			const isSelected = (row: DataPoint) => crossFilter.isSelected(row as Record<string, unknown>);
			const axisType = xAxisOptions.type;
			const shadeLines = axisType === 'time' || axisType === 'value';
			applyCrossFilterHighlight(dataSeries, getSeriesSourceRows, isSelected, {
				skipLines: shadeLines
			});
			if (shadeLines) {
				// A brushed range shades exactly its window, so the band and the box agree.
				visualMaps = crossFilterLineVisualMaps(
					dataSeries,
					getSeriesSourceRows,
					isSelected,
					axisType,
					brushWindow?.x
				);
			}
		}

		return { options: [...dataSeries, ...referencesSeries], modelByIndex, visualMaps };
	});

	const seriesOptions = $derived(seriesComputed.options);
	const crossFilterVisualMaps = $derived(seriesComputed.visualMaps);
	const seriesModelBySeriesIndex = $derived(seriesComputed.modelByIndex);
	const hasDataLabels = $derived(
		seriesOptions.some((series) => 'label' in series && series.label?.show)
	);

	const chartOptions = $derived<EChartsOption & { series?: never; yAxis?: never }>({
		// Prevent data labels from appearing on hover
		axisPointer: {
			triggerEmphasis: hasDataLabels ? false : undefined,
			snap: true
		},
		color: effectiveColorPalette,
		toolbox,
		grid: {
			// +8 accounts for y-axis label
			top: chartMarginPx + 8 + topPadding,
			left: chartMarginPx,
			right: chartMarginPx,
			// Reserve space for the x-axis title graphic only when it's actually visible;
			// otherwise labels-only fits in a tighter footer. Labels margin bumped to 8
			// (was 6/8) so both branches include a touch more air now that the baseline
			// reads lighter. Two-tier month labels ("Jul" over "2019") add a second
			// label line of room; the container grows by the same twoTierExtraHeight,
			// so the plot area's pixel height is unchanged.
			bottom:
				(xAxisModel.isTitleVisible
					? chartMarginPx + xAxisFontSize + 27
					: chartMarginPx + xAxisFontSize + 12) +
				twoTierExtraHeight +
				sliderExtraHeight
		},
		tooltip: {
			trigger: 'axis',
			appendToBody: true,
			extraCssText: elevatedTooltipCss,
			formatter: (arg) => {
				const { success, data: params, error } = tooltipFormatterArgSchema.safeParse(arg);
				if (!success) {
					logger.error({ arg, err: error }, 'Failed to parse tooltip formatter arg');
					return '';
				}

				// Filter to only the hovered series if one is being directly hovered
				const filteredParams =
					hoveredSeriesIndex !== null
						? params.filter((p) => p.seriesIndex === hoveredSeriesIndex)
						: params;

				// If no params after filtering, fall back to all params
				const preFilteredDisplayParams = filteredParams.length > 0 ? filteredParams : params;

				// Drop params whose seriesIndex no longer maps to a live series.
				// This happens transiently when the series list shrinks — e.g.
				// deleting `series="category"` collapses N series to 1 — and
				// echarts re-fires the tooltip once with a stale seriesIndex
				// before its next render. Without this filter the map below
				// dereferences `undefined.tooltip` and crashes the chart.
				const displayParams = preFilteredDisplayParams.filter(
					(p) => seriesOptions[p.seriesIndex] !== undefined && shouldDisplayTooltipParam(p)
				);

				if (displayParams.length === 0) return '';

				const rawXValue = displayParams[0].value[0];
				const formattedXValue = xAxisModel.getFullValue(rawXValue);
				const xName = xAxisModel.title;

				const items = displayParams.map((p) => {
					const rawValue = p.value[1];
					const series = seriesOptions[p.seriesIndex];
					// dataIndex, not seriesIndex: the 100%-stack formatter resolves this
					// series' raw, un-normalized value from the hovered column.
					const formattedValue = series.tooltip?.valueFormatter?.(rawValue, p.dataIndex);

					const yAxisIndex = 'yAxisIndex' in series ? series.yAxisIndex : 0;
					const axis = yAxisIndex === 1 ? y2AxisModel : y1AxisModel;

					// Don't use ECharts placeholder 'series\u0000#' name
					// eslint-disable-next-line no-control-regex
					const seriesName = /^series\u0000\d+$/.test(p.seriesName) ? axis.title : p.seriesName;

					// Extract line style type for line/area charts (solid, dashed, dotted)
					const lineStyle =
						'lineStyle' in series
							? (series.lineStyle as { type?: LineStyleType } | undefined)?.type
							: undefined;

					// Resolve the rendered color from the series config so
					// author overrides via echarts_options / echarts_series_options
					// (particularly lineStyle.color) are reflected in the tooltip
					// swatch — same treatment CustomLegend gets. ECharts' own
					// p.marker uses series.color which ignores lineStyle overrides.
					const renderedColor = getRenderedSeriesColor(
						series as {
							type?: string;
							color?: SeriesColorValue;
							lineStyle?: { color?: SeriesColorValue };
							itemStyle?: { color?: SeriesColorValue };
						},
						''
					);

					// Generate marker based on series type (line, bar, scatter, area)
					// instead of ECharts' default circle marker
					const marker = getSeriesTypeMarker(
						p.seriesType,
						p.marker,
						lineStyle,
						renderedColor || undefined
					);

					// If this series has tooltip_fields, render the extra rows for
					// this specific data item. `p.data` is the raw echarts data
					// item — when tooltip_fields is set, we emit it as
					// `{ value, extras }`; otherwise it's a bare tuple.
					const seriesModel = seriesModelBySeriesIndex[p.seriesIndex];
					const dataItem = p.data as { extras?: Record<string, unknown> } | unknown[] | undefined;
					const extras =
						dataItem && !Array.isArray(dataItem) && typeof dataItem === 'object'
							? dataItem.extras
							: undefined;
					const extrasRows = seriesModel
						? renderTooltipExtras(seriesModel.tooltipFields, extras, localeContext.language)
						: [];

					return {
						seriesType: p.seriesType,
						marker,
						axisName: axis.title,
						seriesName,
						formattedValue,
						extrasRows
					};
				});

				let tooltipTitle: string;
				let tooltipRows: string[];

				if (items[0].seriesType === 'scatter') {
					// point_title is at index 3 in the data array: [x, y, size, pointTitle]
					const pointTitleValue = params[0].value[3] as string | number | undefined;
					// When multiple series share an axis, axisName may be undefined - fall back to seriesName
					const yLabel = items[0].axisName ?? items[0].seriesName;

					// Size value at index 2 (for bubble charts)
					const rawSizeValue = params[0].value[2];
					const sizeLabel = sizeProcessed?.displayAlias;
					const formattedSizeValue =
						rawSizeValue != null && sizeLabel
							? localeContext.formatValue(rawSizeValue, size_fmt, rawSizeValue.toString())
							: undefined;

					// Only show marker + series name row when there are multiple series
					const hasMultipleSeries = seriesInOrder.length > 1 || !!series;
					const seriesRow = hasMultipleSeries
						? `
								<div class="flex flex-row items-center gap-1">
									${items[0].marker}
									<span>${escapeHtml(String(items[0].seriesName))}</span>
								</div>
								<span></span>
							`
						: '';

					const sizeRow = formattedSizeValue
						? `
								<span>${escapeHtml(String(sizeLabel))} <span class="text-[10px] opacity-50">(size)</span></span>
								<span class="text-right">${escapeHtml(formattedSizeValue)}</span>
							`
						: '';

					if (pointTitleValue) {
						tooltipTitle = `<span class="font-semibold">${escapeHtml(pointTitleValue)}</span>`;
						tooltipRows = [
							...(seriesRow ? [seriesRow] : []),
							`
								<span>${escapeHtml(xName)}</span>
								<span class="text-right">${escapeHtml(formattedXValue)}</span>
							`,
							`
								<span>${escapeHtml(String(yLabel))}</span>
								<span class="text-right">${escapeHtml(String(items[0].formattedValue))}</span>
							`,
							...(sizeRow ? [sizeRow] : []),
							...items[0].extrasRows
						];
					} else {
						if (hasMultipleSeries) {
							tooltipTitle = `
								<div class="flex flex-row items-center gap-1">
									${items[0].marker}
									<span>${escapeHtml(String(items[0].seriesName))}</span>
								</div>
							`;
						} else {
							tooltipTitle = '';
						}
						tooltipRows = [
							`
								<span>${escapeHtml(xName)}</span>
								<span class="text-right">${escapeHtml(formattedXValue)}</span>
							`,
							`
								<span>${escapeHtml(String(yLabel))}</span>
								<span class="text-right">${escapeHtml(String(items[0].formattedValue))}</span>
							`,
							...(sizeRow ? [sizeRow] : []),
							...items[0].extrasRows
						];
					}
				} else {
					// point_title is at index 3 in the data array: [x, y, size, pointTitle]
					// For bar/line/area, all displayed items share the same x; if any of them
					// carries a non-empty pointTitle, surface it as the tooltip title and
					// drop x to a row below (mirrors scatter behaviour).
					const pointTitleValue = displayParams
						.map((p) => p.value[3])
						.find((v): v is string => typeof v === 'string' && v.length > 0);

					// One series-value row per item, followed inline by that
					// series' tooltip_fields rows (each field is already two
					// grid cells, so they slot straight into the parent grid).
					const renderItemBlock = (item: (typeof items)[number]) => {
						const row = `
							<div class="flex flex-row items-center gap-1">
								${item.marker}
								<span>${escapeHtml(String(item.seriesName))}</span>
							</div>
							<span class="text-right">${escapeHtml(String(item.formattedValue))}</span>
						`;
						return [row, ...item.extrasRows];
					};

					if (pointTitleValue) {
						tooltipTitle = `<span class="font-semibold">${escapeHtml(pointTitleValue)}</span>`;
						tooltipRows = [
							`
								<span>${escapeHtml(xName)}</span>
								<span class="text-right">${escapeHtml(formattedXValue)}</span>
							`,
							...items.flatMap(renderItemBlock)
						];
					} else {
						tooltipTitle = `<span class="font-semibold">${escapeHtml(formattedXValue)}</span>`;
						tooltipRows = items.flatMap(renderItemBlock);
					}
				}

				return `
					<div class="flex flex-col">
						${tooltipTitle}
						<div class="grid grid-cols-[auto_auto] gap-x-4">
							${tooltipRows.join('')}
						</div>
					</div>
				`;
			}
		},
		legend: {
			show: false,
			orient: 'horizontal',
			top: '0%'
		},
		xAxis:
			crossFilter.canSelect && !continuousX
				? { ...xAxisOptions, triggerEvent: true }
				: xAxisOptions,
		...(brushSelect ? crossFilterBrushOptions(brushShape) : {}),
		animation: true,
		animationDuration: 800,
		animationEasing: 'cubicInOut',
		transition: ['all'],
		graphic: [xAxisModel.axisTitleGraphic]
	});

	const yAxisOptions = $derived([y1AxisModel, y2AxisModel].map((axis) => axis.axisConfig));

	// Final merge order (last wins via lodash deep merge):
	//   1. chartOptions          — Studio-computed defaults + structured props
	//   2. series/yAxis arrays   — computed per-series and per-axis
	//   3. props.echarts_options — author's raw ECharts overrides (deep-merged
	//      over everything including xAxis/yAxis/series — partial overrides
	//      win on a key-by-key basis without clobbering computed siblings)
	const options: EChartsOption = $derived.by(() => {
		transformOptions?.(chartOptions);
		return merge(
			{},
			chartOptions,
			{ series: seriesOptions, yAxis: yAxisOptions },
			crossFilterVisualMaps.length > 0 ? { visualMap: crossFilterVisualMaps } : {},
			props.echarts_options ? sanitizeEchartsOptions(props.echarts_options) : {}
		);
	});

	const ready = $derived(!loading);
	let stableOptions: EChartsOption = $state({});
	$effect(() => {
		if (ready) {
			stableOptions = options;
		}
	});

	let chart: EChartsInstance | undefined = $state(undefined);

	// Track which series is being directly hovered for hybrid tooltip behavior
	let hoveredSeriesIndex: number | null = $state(null);
	let lastHighlightedDataIndex: number | null = $state(null);
	let mouseoutTimeout: ReturnType<typeof setTimeout> | null = null;
	const MOUSEOUT_DEBOUNCE_MS = 100;

	// Set up mouseover/mouseout handlers for series-specific tooltip
	$effect(() => {
		if (!chart) return;

		const clearHighlight = () => {
			if (hoveredSeriesIndex !== null && lastHighlightedDataIndex !== null) {
				chart?.dispatchAction({
					type: 'downplay',
					seriesIndex: hoveredSeriesIndex,
					dataIndex: lastHighlightedDataIndex
				});
			}
			hoveredSeriesIndex = null;
			lastHighlightedDataIndex = null;
		};

		const handleMouseOver = (params: { seriesIndex?: number }) => {
			// Cancel any pending mouseout
			if (mouseoutTimeout) {
				clearTimeout(mouseoutTimeout);
				mouseoutTimeout = null;
			}

			if (typeof params.seriesIndex === 'number') {
				// Clear highlight from previous series if switching to a different one
				if (
					hoveredSeriesIndex !== null &&
					hoveredSeriesIndex !== params.seriesIndex &&
					lastHighlightedDataIndex !== null
				) {
					chart?.dispatchAction({
						type: 'downplay',
						seriesIndex: hoveredSeriesIndex,
						dataIndex: lastHighlightedDataIndex
					});
					lastHighlightedDataIndex = null;
				}
				hoveredSeriesIndex = params.seriesIndex;
			}
		};

		const handleMouseOut = () => {
			// Debounce the mouseout to smooth transitions between series
			if (mouseoutTimeout) {
				clearTimeout(mouseoutTimeout);
			}
			mouseoutTimeout = setTimeout(() => {
				clearHighlight();
				mouseoutTimeout = null;
			}, MOUSEOUT_DEBOUNCE_MS);
		};

		// Highlight the nearest point when axis pointer moves while hovering a series
		const handleAxisPointerUpdate = (params: unknown) => {
			if (hoveredSeriesIndex === null) return;

			const { dataIndex } = params as { dataIndex?: number };
			if (typeof dataIndex !== 'number') return;

			// Clear previous highlight if different point
			if (lastHighlightedDataIndex !== null && lastHighlightedDataIndex !== dataIndex) {
				chart?.dispatchAction({
					type: 'downplay',
					seriesIndex: hoveredSeriesIndex,
					dataIndex: lastHighlightedDataIndex
				});
			}

			// Highlight the current point
			chart?.dispatchAction({
				type: 'highlight',
				seriesIndex: hoveredSeriesIndex,
				dataIndex: dataIndex
			});
			lastHighlightedDataIndex = dataIndex;
		};

		chart.on('mouseover', handleMouseOver);
		chart.on('mouseout', handleMouseOut);
		chart.on('updateAxisPointer', handleAxisPointerUpdate);

		return () => {
			if (mouseoutTimeout) {
				clearTimeout(mouseoutTimeout);
			}
			chart?.off('mouseover', handleMouseOver);
			chart?.off('mouseout', handleMouseOut);
			chart?.off('updateAxisPointer', handleAxisPointerUpdate);
		};
	});

	// Activate zoom mode automatically
	$effect(() => {
		if (!chart || !zoomActive) {
			return () => {};
		}

		const handleFinished = () => {
			if (chart) {
				chart.dispatchAction({
					type: 'takeGlobalCursor',
					key: 'dataZoomSelect',
					dataZoomSelectActive: true
				});
			}
		};

		chart.on('finished', handleFinished);
		handleFinished();

		return () => {
			chart?.off('finished', handleFinished);
		};
	});

	let mouseDownPos: { x: number; y: number } | null = $state(null);
	// True only mid drag-zoom on this chart (vs a zoom connect pushed in).
	let isZoomSource = false;
	let normalizingZoom = false;

	// connect propagates absolute dataZoom; re-emit y as a percentage so each linked chart
	// zooms to its own scale, not this one's y-range (x left absolute → same dates).
	$effect(() => {
		if (!chart || !zoomActive || !props.connect_group) return () => {};

		const normalizeY = () => {
			if (normalizingZoom || !isZoomSource || !chart) return;
			const zooms = (chart.getOption() as { dataZoom?: Array<Record<string, unknown>> }).dataZoom;
			if (!Array.isArray(zooms)) return;
			const batch = zooms
				.map((dz, dataZoomIndex) => ({ dz, dataZoomIndex }))
				.filter(
					({ dz }) =>
						dz.yAxisIndex != null &&
						dz.xAxisIndex == null &&
						typeof dz.start === 'number' &&
						typeof dz.end === 'number'
				)
				.map(({ dz, dataZoomIndex }) => ({
					dataZoomIndex,
					start: dz.start as number,
					end: dz.end as number,
					startValue: null,
					endValue: null
				}));
			if (!batch.length) return;
			normalizingZoom = true;
			chart.dispatchAction({ type: 'dataZoom', batch } as Parameters<
				typeof chart.dispatchAction
			>[0]);
			normalizingZoom = false;
		};

		chart.on('datazoom', normalizeY);
		return () => chart?.off('datazoom', normalizeY);
	});

	function handlePointerDown(e: MouseEvent | TouchEvent) {
		brushArmed = brushSelect;
		if (!zoomActive) return;
		const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
		const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
		mouseDownPos = { x: clientX, y: clientY };
		isZoomSource = true;
	}

	function handlePointerUp(e: MouseEvent | TouchEvent) {
		// A click with no drag fires no brushEnd; disarm after this mouseup's own brushEnd (a document listener) has run.
		if (brushArmed) setTimeout(() => (brushArmed = false), 0);
		if (!zoomActive || !chart || !mouseDownPos) return;
		const clientX = 'changedTouches' in e ? e.changedTouches[0].clientX : e.clientX;
		const clientY = 'changedTouches' in e ? e.changedTouches[0].clientY : e.clientY;

		const deltaX = Math.abs(clientX - mouseDownPos.x);
		const deltaY = Math.abs(clientY - mouseDownPos.y);

		if (deltaX < ZOOM_CLICK_THRESHOLD_PX && deltaY < ZOOM_CLICK_THRESHOLD_PX) {
			chart.dispatchAction({
				type: 'dataZoom',
				start: 0,
				end: 100
			});
		}

		mouseDownPos = null;
		// Clear after the toolbox's datazoom event (same mouseup) has fired.
		setTimeout(() => (isZoomSource = false), 0);
	}
</script>

<div
	class="flex w-full flex-col"
	class:h-full={!height}
	style:height={height
		? `${height + xAxisExtraHeight + twoTierExtraHeight + sliderExtraHeight}px`
		: undefined}
>
	{#if title || subtitle}
		<ComponentTitle {title} {subtitle} {info} {info_link} {info_link_title} />
	{/if}
	<!-- With cross-filtering, Escape after a click would otherwise ring the whole chart. -->
	<button
		class="relative z-0 flex min-h-0 flex-1 cursor-default flex-col justify-end"
		class:outline-none={crossFilter.active}
		class:select-none={brushSelect}
		tabindex={crossFilter.active ? -1 : undefined}
		onmousedown={zoom || brushSelect ? handlePointerDown : undefined}
		onmouseup={zoom || brushSelect ? handlePointerUp : undefined}
		ontouchstart={zoom || brushSelect ? handlePointerDown : undefined}
		ontouchend={zoom || brushSelect ? handlePointerUp : undefined}
	>
		{#if chart && legend && legend_location === 'top'}
			<CustomLegend
				chartInstance={chart}
				onSelect={legendSelect}
				isSelected={legendIsSelected}
				hasSelection={crossFilter.hasPeerSelection}
			/>
		{/if}

		<ECharts
			bind:chart
			class={cn('h-full w-full flex-1', !height && 'min-h-[215px]')}
			style={!height && xAxisExtraHeight + twoTierExtraHeight + sliderExtraHeight > 0
				? `min-height: ${DEFAULT_CHART_MIN_HEIGHT_PX + xAxisExtraHeight + twoTierExtraHeight + sliderExtraHeight}px`
				: undefined}
			options={stableOptions}
			group={props.connect_group}
			onSeriesClick={crossFilter.canSelect ? handleSeriesClick : undefined}
			onAxisClick={crossFilter.canSelect ? handleAxisClick : undefined}
			onBlankClick={crossFilter.canSelect ? handleBlankClick : undefined}
			onBrushEnd={brushSelect ? handleBrushEnd : undefined}
			onOptionsApplied={brushSelect || crossFilter.active ? afterOptionsApplied : undefined}
			onExtraHeightChange={(extraHeight) => {
				xAxisExtraHeight = extraHeight;
			}}
		/>

		{#if chart && legend && legend_location === 'bottom'}
			<CustomLegend
				chartInstance={chart}
				onSelect={legendSelect}
				isSelected={legendIsSelected}
				hasSelection={crossFilter.hasPeerSelection}
			/>
		{/if}

		{#if loading}
			<div class="absolute top-2 right-2">
				<LoaderCircle class="text-muted-foreground h-4 w-4 animate-spin [animation-duration:1s]" />
			</div>
		{/if}

		<SamplingIndicator
			{isSampled}
			dataLength={seriesInOrder.reduce((sum, s) => sum + (s.query?.result?.rows?.length ?? 0), 0)}
			totalCount={seriesInOrder.reduce((sum, s) => sum + (s.query?.count ?? 0), 0)}
		/>
	</button>
</div>

<div class="hidden">
	{@render children?.()}
</div>
