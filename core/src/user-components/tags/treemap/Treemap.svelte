<script lang="ts">
	import type { EChartsOption } from 'echarts';
	import ECharts from '../echarts/ECharts.svelte';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import SamplingIndicator from '../../common/SamplingIndicator.svelte';
	import type { UserComponentProps } from '../../types';
	import { schema } from './schema';
	import { getComponentWrapperContext } from '../../common/component-wrapper-context';
	import ComponentTitle from '../../common/ComponentTitle.svelte';
	import type { ECharts as EChartsInstance } from 'echarts';
	import { cn } from '../../../shadcn/utils';
	import { getDefaultConnection } from '../../../QueryService.context';
	import { processColumnExpression } from '../../common/sql-expression-utils';
	import { getQueryInfoContext } from '../../../query-info-context.svelte';
	import { getRepeatContext } from '../repeat/repeat-context';
	import { Query } from '../../../Query.svelte';
	import { getLocaleContext } from '../../../locale/locale.context.svelte';
	import type { DataPoint } from '../../types';
	import { getPageFiltersContext } from '../../../page-filters-context';
	import { getInlineQueriesContext } from '../../common/inline-queries';
	import { VariableProcessor } from '../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../common/use-variable-processing';
	import { stableQueries, componentSqlEnv } from '../../component-sql';
	import { treemapSql, resolveTreemapSqlInputs } from './sql';
	import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
	import { getProjectSettingsContext } from '../../../project-settings.context';
	import { getAutoRefreshContext } from '../../../auto-refresh.context.svelte';
	import { mergeEchartsOptions } from '../../common/echarts-options-attributes';
	import { getElevatedChartTooltipCss } from '../../common/chart-tooltip-elevation';
	import {
		extractTooltipExtras,
		escapeHtml,
		renderTooltipExtras
	} from '../../common/tooltip-fields';
	import { getMetricsCatalogContext } from '../../../metrics/metrics-catalog';
	import {
		createCrossFilterBinding,
		isMultiSelectEvent,
		withCrossFilterProps
	} from '../../../cross-filter/cross-filter-binding.svelte';
	import {
		crossFilterDimOpacity,
		fadeCrossFilterHighlight
	} from '../echarts/cross-filter-highlight';
	import type { ECElementEvent } from 'echarts';

	const localeContext = getLocaleContext();
	const formatValue = $derived(localeContext.formatValue);

	const { getComponentId, setError, hasBlockingErrors } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();

	type Props = UserComponentProps<typeof schema> & SQLProps;

	const props: Props = $props();
	const height = $derived(props.height);
	const value_fmt = $derived(props.value_fmt);
	const show_values = $derived(props.show_values);
	const chart_options = $derived(props.chart_options);
	const color_palette = $derived(chart_options?.color_palette);
	const series_colors = $derived(chart_options?.series_colors);

	const hasValidationErrors = $derived(hasBlockingErrors());

	const connection = getDefaultConnection();
	const repeatFilters = getRepeatContext()?.filters;
	const pageFilters = getPageFiltersContext();
	const inlineQueries = getInlineQueriesContext();

	// === VARIABLE INTERPOLATION ===
	// 1. Create VariableProcessor
	const variableProcessor = $derived.by(() => {
		const filterContexts = [repeatFilters, pageFilters].filter(
			(ctx): ctx is NonNullable<typeof ctx> => ctx !== undefined
		);
		if (filterContexts.length === 0 || !inlineQueries) return null;
		return new VariableProcessor(filterContexts, inlineQueries);
	});

	const metricsCatalog = getMetricsCatalogContext();
	const getProjectSettings = getProjectSettingsContext();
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
	const { resolveText } = $derived(env.resolvers);

	const sqlInputs = $derived(resolveTreemapSqlInputs(props, env));

	const metricCompiled = $derived(sqlInputs.metricCompiled);
	const resolvedCategory = $derived(sqlInputs.category);
	const resolvedGroup = $derived(sqlInputs.group);
	const resolvedValue = $derived(sqlInputs.value);
	const title = $derived(resolveText(props.title) ?? '');
	const subtitle = $derived(resolveText(props.subtitle) ?? '');
	const info = $derived(resolveText(props.info) ?? '');
	const info_link = $derived(resolveText(props.info_link) ?? '');
	const info_link_title = $derived(resolveText(props.info_link_title) ?? '');
	const effectiveValueFmt = $derived(
		resolveText(props.value_fmt) ??
			value_fmt ??
			(metricCompiled ? metricCompiled.columnFormats[metricCompiled.name] : undefined) ??
			'num'
	);
	const processedTooltip = $derived(sqlInputs.tooltip);

	// Process columns using the new system (with resolved variable values)
	const categoryProcessed = $derived.by(() => {
		return processColumnExpression({ value: resolvedCategory }, connection.dialect);
	});

	const groupProcessed = $derived.by(() => {
		if (!resolvedGroup) return null;
		return processColumnExpression({ value: resolvedGroup }, connection.dialect);
	});

	const valueProcessed = $derived.by(() => {
		return processColumnExpression({ value: resolvedValue ?? '' }, connection.dialect);
	});

	// Extract column aliases for use in chart rendering
	const categoryColumn = $derived(categoryProcessed.alias);
	const groupColumn = $derived(groupProcessed?.alias ?? null);
	const valueColumn = $derived(valueProcessed.alias);

	// Leaves select on (group, category) when grouped so a category repeated
	// across groups isn't conflated; group bands themselves aren't selectable.
	const crossFilter = createCrossFilterBinding({
		enabled: () => props.cross_filter,
		selectColumns: () => props.cross_filter_columns,
		data: () => sqlInputs.tableName,
		connection: () => connection,
		columns: () => {
			if (!resolvedCategory) return [];
			const columns = [{ alias: categoryProcessed.alias, sql: categoryProcessed.sqlWithoutAlias }];
			if (groupProcessed) {
				columns.unshift({ alias: groupProcessed.alias, sql: groupProcessed.sqlWithoutAlias });
			}
			return columns;
		},
		resultColumns: () => query.result?.columns
	});
	$effect(() => crossFilter.register());

	function handleSeriesClick(params: ECElementEvent) {
		const row = (params.data as { row?: DataPoint } | undefined)?.row;
		if (!row) return;
		crossFilter.toggle(row as Record<string, unknown>, {
			multi: isMultiSelectEvent(params.event?.event)
		});
	}

	function handleBlankClick() {
		if (crossFilter.hasPeerSelection) crossFilter.clear();
	}

	const keepStable = stableQueries<SQLQueryConfig>();
	const queries = $derived(
		keepStable(
			hasValidationErrors
				? []
				: treemapSql.queries(withCrossFilterProps(props, crossFilter), env, undefined)
		)
	);
	const queryConfig = $derived(queries.find((q) => q.role === 'data')?.config);
	const autoRefreshCtx = getAutoRefreshContext();
	const query = new Query(
		() => queryConfig,
		{
			connection,
			filterContexts: [repeatFilters, pageFilters],
			inlineQueries,
			projectSettings: getProjectSettingsContext(),
			defaultRefreshInterval: () => autoRefreshCtx?.intervalSeconds ?? 0,
			metricsCatalog
		},
		{ refreshInterval: () => props.refresh_interval }
	);

	$effect(() => {
		return queryInfoContext?.registerQuery(componentId, 'treemap', query, title);
	});

	$effect(() => {
		setError(query.result?.error ?? undefined);
	});

	const data = $derived(query.result?.rows ?? []);

	// Transform rows into treemap nodes. Leaves carry `extras` (raw
	// tooltip_fields values) so the tooltip formatter can read them; group
	// nodes aggregate many rows and get none.
	const treemapData = $derived.by(() => {
		const rawData = data as DataPoint[];
		const tooltipFields = processedTooltip.fields;
		const dimUnselected = crossFilter.hasPeerSelection;

		const buildLeaf = (row: DataPoint) => {
			const name = String(row[categoryColumn] ?? 'null');
			const seriesColor = series_colors?.[name];
			const extras = extractTooltipExtras(row, tooltipFields);
			const dimmed = dimUnselected && !crossFilter.isSelected(row as Record<string, unknown>);
			const itemStyle =
				seriesColor || dimmed
					? {
							...(seriesColor && { color: seriesColor }),
							...(dimmed && { opacity: crossFilterDimOpacity() })
						}
					: undefined;
			return {
				name,
				value: Number(row[valueColumn]) || 0,
				row,
				...(itemStyle && { itemStyle }),
				...(extras && { extras })
			};
		};

		if (!groupColumn) {
			return rawData.map(buildLeaf);
		}

		const groups = new Map<string, ReturnType<typeof buildLeaf>[]>();
		rawData.forEach((row) => {
			const groupName = String(row[groupColumn] ?? 'null');
			const children = groups.get(groupName) ?? [];
			children.push(buildLeaf(row));
			groups.set(groupName, children);
		});

		return Array.from(groups, ([name, children]) => {
			const seriesColor = series_colors?.[name];
			return {
				name,
				children,
				...(seriesColor && { itemStyle: { color: seriesColor } })
			};
		});
	});

	const loading: boolean = $derived(query.loading);

	// Determine if server-side sampling was applied
	const isSampled = $derived(Boolean(query.samplingForced));

	// Raises this chart's tooltip above the floating chat pane when rendered
	// inside it; '' (ECharts default) everywhere else.
	const elevatedTooltipCss = getElevatedChartTooltipCss();
	const baseOptions = $derived<EChartsOption>({
		tooltip: {
			trigger: 'item',
			// Render on <body> so the tooltip isn't clipped by the chart
			// wrapper's overflow-hidden (matches combo/horizontal_bar/candlestick).
			appendToBody: true,
			extraCssText: elevatedTooltipCss,
			// Same layout combo_chart uses: bold header + 2-col grid.
			// Group nodes show their summed value; leaves also show any
			// tooltip_fields extras.
			formatter(params) {
				const param = Array.isArray(params) ? params[0] : params;
				const rawValue = typeof param.value === 'number' ? param.value : Number(param.value) || 0;
				const formattedValue = formatValue(rawValue, effectiveValueFmt, rawValue.toString());
				const extras = (param.data as { extras?: Record<string, unknown> } | undefined)?.extras;
				const extraRows = renderTooltipExtras(
					processedTooltip.fields,
					extras,
					localeContext.language
				);
				return `
					<div class="flex flex-col">
						<span class="font-semibold">${escapeHtml(param.name)}</span>
						<div class="grid grid-cols-[auto_auto] gap-x-4">
							<span>${escapeHtml(valueProcessed.displayAlias)}</span>
							<span class="text-right">${escapeHtml(formattedValue)}</span>
							${extraRows.join('')}
						</div>
					</div>
				`;
			}
		},
		color: color_palette,
		series: [
			{
				type: 'treemap',
				left: 0,
				right: 0,
				top: 0,
				bottom: 0,
				// A treemap is a static overview in a report: no zoom-on-click
				// or breadcrumb navigation, which read as broken interactions
				// inside a scrollable page.
				roam: false,
				nodeClick: false,
				breadcrumb: { show: false },
				label: {
					show: true,
					formatter: (params) => {
						if (!show_values) return params.name;
						const rawValue =
							typeof params.value === 'number' ? params.value : Number(params.value) || 0;
						return `${params.name}\n${formatValue(rawValue, effectiveValueFmt, rawValue.toString())}`;
					}
				},
				// When grouped, show the group name in a band above its children
				...(groupColumn && {
					upperLabel: {
						show: true,
						height: 22
					}
				}),
				itemStyle: {
					gapWidth: 2,
					borderWidth: groupColumn ? 2 : 0,
					borderColorSaturation: 0.5
				},
				emphasis: {
					focus: 'descendant'
				},
				data: treemapData
			}
		],
		animation: true,
		animationDuration: 800,
		animationEasing: 'cubicInOut'
	});

	// Author escape hatches: deep-merge echarts_series_options into every
	// series entry, then echarts_options over the whole config (wins last).
	const options = $derived.by(() => mergeEchartsOptions(baseOptions, props));

	const ready = $derived(!query.loading);
	let stableOptions: EChartsOption = $state({});
	$effect(() => {
		if (ready) {
			stableOptions = options;
		}
	});

	let chart: EChartsInstance | undefined = $state(undefined);
</script>

<div
	class="flex w-full flex-col"
	class:h-full={!height}
	style:height={height ? `${height}px` : undefined}
>
	{#if title || subtitle}
		<ComponentTitle {title} {subtitle} {info} {info_link} {info_link_title} />
	{/if}

	<div class="relative z-0 flex min-h-0 flex-1 flex-col justify-end">
		<ECharts
			bind:chart
			class={cn('h-full w-full flex-1', !height && 'min-h-[215px]')}
			options={stableOptions}
			group={props.connect_group}
			onSeriesClick={crossFilter.canSelect ? handleSeriesClick : undefined}
			onBlankClick={crossFilter.canSelect ? handleBlankClick : undefined}
			onOptionsApplied={crossFilter.active ? fadeCrossFilterHighlight : undefined}
		/>

		<div class="absolute top-2 right-2">
			<LoaderCircle
				class="text-muted-foreground animate-spin [animation-duration:1s] {loading
					? 'opacity-100'
					: 'opacity-0'} h-4 w-4 transition-opacity duration-500"
			/>
		</div>

		<SamplingIndicator {isSampled} dataLength={data.length} totalCount={query.count} />
	</div>
</div>
