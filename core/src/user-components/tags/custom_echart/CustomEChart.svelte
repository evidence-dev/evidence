<script lang="ts">
	import type { EChartsOption } from 'echarts';
	import ECharts from '../echarts/ECharts.svelte';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import SamplingIndicator from '../../common/SamplingIndicator.svelte';
	import type { UserComponentProps } from '../../types';
	import { schema } from './schema';
	import { getComponentWrapperContext } from '../../common/component-wrapper-context';
	import ComponentTitle from '../../common/ComponentTitle.svelte';
	import { cn } from '../../../shadcn/utils';
	import { getDefaultConnection } from '../../../QueryService.context';
	import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
	import { customEchartSql } from './sql';
	import { stableQueries, componentSqlEnv } from '../../component-sql';
	import { buildCustomEchartOptions, crossFilterHighlightGap } from './build-custom-echart-options';
	import { getElevatedChartTooltipCss } from '../../common/chart-tooltip-elevation';
	import { logger } from '../../../shims/logger';
	import {
		parseCustomEchartConfig,
		type ParsedCustomEchartConfig
	} from './parse-custom-echart-config';
	import { shouldBeJsMode } from './schema';
	import { applyFormatCodes } from './apply-format-codes';
	import { interpolateJsSource } from './interpolate-js-source';
	import EChartSandbox from './sandbox/EChartSandbox.svelte';
	import {
		ComponentErrorSource,
		getSandboxRuntimeErrorsContext
	} from '../../sandbox-runtime-errors-context.svelte';
	import SandboxDiagnostics from '../../sandbox/SandboxDiagnostics.svelte';
	import { getRendererContext } from '../../Renderer/renderer-context';
	import { getQueryInfoContext } from '../../../query-info-context.svelte';
	import { getRepeatContext } from '../repeat/repeat-context';
	import { Query } from '../../../Query.svelte';
	import { getPageFiltersContext } from '../../../page-filters-context';
	import { getInlineQueriesContext } from '../../common/inline-queries';
	import { VariableProcessor } from '../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../common/use-variable-processing';
	import { getProjectSettingsContext } from '../../../project-settings.context';
	import { getAutoRefreshContext } from '../../../auto-refresh.context.svelte';
	import {
		createCrossFilterBinding,
		isMultiSelectEvent,
		withCrossFilterProps
	} from '../../../cross-filter/cross-filter-binding.svelte';
	import { crossFilterDimOpacity } from '../echarts/cross-filter-highlight';
	import type { ECElementEvent } from 'echarts';
	import { getLocaleContext } from '../../../locale/locale.context.svelte';

	const { getComponentId, setError, hasBlockingErrors } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();
	// Optional — only set on editor surfaces. When present, sandbox diagnostics
	// (console.error/warn, uncaught throws inside user code) get pushed here so
	// the chat panel can include them in debug_code requests. Visual error
	// display via setError still fires independently.
	const sandboxRuntimeErrors = getSandboxRuntimeErrorsContext();
	const rendererContext = getRendererContext();

	// `config` is the tag body's fence content, injected by the schema transform
	type Props = UserComponentProps<typeof schema> & SQLProps & { config?: string };

	const props: Props = $props();
	const height = $derived(props.height);
	const renderer = $derived(props.renderer ?? 'canvas');

	const hasValidationErrors = $derived(hasBlockingErrors());

	const connection = getDefaultConnection();
	const repeatFilters = getRepeatContext()?.filters;
	const pageFilters = getPageFiltersContext();
	const inlineQueries = getInlineQueriesContext();

	const variableProcessor = $derived.by(() => {
		const filterContexts = [repeatFilters, pageFilters].filter(
			(ctx): ctx is NonNullable<typeof ctx> => ctx !== undefined
		);
		if (filterContexts.length === 0 || !inlineQueries) return null;
		return new VariableProcessor(filterContexts, inlineQueries);
	});

	const getProjectSettings = getProjectSettingsContext();
	const env = $derived(
		componentSqlEnv({
			variableProcessor: variableProcessor,
			dialect: connection.dialect,
			metricsCatalog: undefined,
			projectSettings: getProjectSettings(),
			filterContexts: [repeatFilters, pageFilters],
			inlineQueries
		})
	);
	const { resolveText } = $derived(env.resolvers);

	// `shouldBeJsMode` is the single source of truth for routing — same call
	// the validator uses, so edit-time errors and runtime branching can't drift.
	// Auto-detects from the body: bodies that parse as JSON5 take the
	// host-rendered path; anything that fails JSON5 syntax but validates as
	// JS routes to the sandboxed iframe.
	const isJs = $derived(shouldBeJsMode(props.config));
	// In JS mode the body is code, not JSON — skip the declarative parse (the
	// sandbox evaluates it and reports its own errors).
	const parsedConfig = $derived<ParsedCustomEchartConfig>(
		isJs ? { config: {} } : parseCustomEchartConfig(props.config)
	);
	// Recursively interpolates {{ }} variables in any string value inside the
	// config, then turns "fmt:<code>" formatter strings into real functions
	const localeContext = getLocaleContext();
	const resolvedConfig = $derived(
		applyFormatCodes(
			parsedConfig.config ? resolveText(parsedConfig.config) : {},
			localeContext.language
		)
	);
	// JS-mode body: interpolate {{ }} over the raw source as injection-safe JS
	// literals (a filter value can't break out into code).
	const jsSource = $derived(
		isJs ? interpolateJsSource(props.config ?? '', (token) => resolveText(token) ?? '') : ''
	);

	// Register this component with the page-level error-aggregation context
	// on mount; unregister on unmount. The source IS the component's local
	// error log — there is no cross-cutting buffer to coordinate with.
	// register/unregister are pure writes (SvelteMap.set/.delete) so no
	// caller-side untrack needed — they don't subscribe this effect to the
	// context's source map.
	// Without a page context (CLI, preview) the block keeps its own list, so the diagnostics strip still has something to show.
	let errorSource = $state<ComponentErrorSource | undefined>();
	$effect(() => {
		if (!sandboxRuntimeErrors) {
			errorSource = new ComponentErrorSource(componentId, 'custom_echart');
			return;
		}
		errorSource = sandboxRuntimeErrors.register(componentId, 'custom_echart');
		return () => {
			sandboxRuntimeErrors.unregister(componentId);
			errorSource = undefined;
		};
	});

	// When the body changes, reset this component's entries so the agent's
	// next debug_code call doesn't reason against stale failures from a
	// version the author has already moved past (a JSON5 body has no sandbox
	// runtime, but it can carry the highlight-gap warning below). clear() reads
	// entries.length internally; ComponentErrorSource untracks that read so
	// the effect doesn't subscribe to entries (would clear on every push).
	$effect(() => {
		if (isJs) void jsSource;
		else void props.config;
		errorSource?.clear();
	});
	let sandboxError = $state<string | undefined>(undefined);
	const title = $derived(resolveText(props.title) ?? '');
	const subtitle = $derived(resolveText(props.subtitle) ?? '');
	const info = $derived(resolveText(props.info) ?? '');
	const info_link = $derived(resolveText(props.info_link) ?? '');
	const info_link_title = $derived(resolveText(props.info_link_title) ?? '');
	// Nothing can infer which fields an author-drawn mark represents, so the chart only
	// becomes a source when `cross_filter_columns` names them; `select *` keeps alias = column.
	const crossFilter = createCrossFilterBinding({
		enabled: () => props.cross_filter,
		data: () => resolveText(props.data),
		connection: () => connection,
		columns: () => (props.cross_filter_columns ?? []).map((name) => ({ alias: name, sql: name })),
		selectColumns: () => props.cross_filter_columns,
		resultColumns: () => query.result?.columns
	});
	$effect(() => crossFilter.register());

	function handleSeriesClick(params: ECElementEvent) {
		const row = clickedRow(params);
		if (row) crossFilter.toggle(row, { multi: isMultiSelectEvent(params.event?.event) });
	}
	function handleBlankClick() {
		if (crossFilter.hasPeerSelection) crossFilter.clear();
	}
	// A dataset-driven mark hands back its source row; an author-mapped item (`{ name, value }`)
	// lacks the selected columns and falls back to the row at its index (right when row-aligned).
	function clickedRow(params: ECElementEvent): Record<string, unknown> | undefined {
		const datum = params.data;
		const item =
			datum !== null && typeof datum === 'object' && !Array.isArray(datum)
				? (datum as Record<string, unknown>)
				: undefined;
		const columns = props.cross_filter_columns ?? [];
		return item && columns.every((column) => column in item)
			? item
			: (rows[params.dataIndex] as Record<string, unknown> | undefined);
	}

	// Row indexes a peer selection keeps at full opacity; undefined while nothing is selected.
	const selectedRows = $derived.by(() => {
		if (!crossFilter.hasPeerSelection) return undefined;
		const selected = new Set<number>();
		rows.forEach((row, i) => {
			if (crossFilter.isSelected(row as Record<string, unknown>)) selected.add(i);
		});
		return selected;
	});
	const crossFilterHighlight = $derived(
		selectedRows ? { selected: selectedRows, dimOpacity: crossFilterDimOpacity() } : undefined
	);
	const sandboxCrossFilter = $derived(
		crossFilter.active
			? {
					canSelect: crossFilter.canSelect,
					columns: props.cross_filter_columns ?? [],
					selected: selectedRows ? [...selectedRows] : null,
					dimOpacity: crossFilterDimOpacity()
				}
			: undefined
	);

	const keepStable = stableQueries<SQLQueryConfig>();
	const queries = $derived(
		keepStable(
			hasValidationErrors
				? []
				: customEchartSql.queries(withCrossFilterProps(props, crossFilter), env, undefined)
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
			defaultRefreshInterval: () => autoRefreshCtx?.intervalSeconds ?? 0
		},
		{ refreshInterval: () => props.refresh_interval }
	);

	$effect(() => {
		return queryInfoContext?.registerQuery(componentId, 'custom_echart', query, title);
	});

	$effect(() => {
		const configError = isJs ? sandboxError : parsedConfig.error;
		setError(configError ?? query.error ?? undefined);
	});

	const rows = $derived(query.result?.rows ?? []);
	const columns = $derived(query.result?.columns ?? []);
	const columnNames = $derived(columns.map((column) => column.name));

	// The sandboxed path reports the same gap from inside the iframe, where its option is built.
	const highlightGap = $derived(
		!isJs && crossFilter.canSelect
			? crossFilterHighlightGap(resolvedConfig, columnNames)
			: undefined
	);
	// Re-reported after every body change, since the reset above empties the feed.
	$effect(() => {
		void props.config;
		if (!highlightGap) return;
		logger.warn(highlightGap);
		errorSource?.report({ level: 'warn', source: 'script', message: highlightGap });
	});

	const loading: boolean = $derived(query.loading);
	const isSampled = $derived(Boolean(query.samplingForced));

	// Host-rendered (JSON5) path only: body-append the author's tooltip so the
	// chart wrapper can't clip it, like every built-in chart. The sandboxed JS
	// path renders inside its own iframe and builds options in runtime-entry.
	const elevatedTooltipCss = getElevatedChartTooltipCss();
	const options = $derived<EChartsOption>(
		buildCustomEchartOptions(resolvedConfig, rows, columnNames, {
			hostTooltipExtraCssText: elevatedTooltipCss,
			crossFilterHighlight
		})
	);

	const ready = $derived(!query.loading);
	let stableOptions: EChartsOption = $state({});
	$effect(() => {
		if (ready) {
			stableOptions = options;
		}
	});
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
		{#if isJs}
			<EChartSandbox
				class={cn('h-full w-full flex-1')}
				userCode={jsSource}
				{rows}
				{columns}
				{renderer}
				{height}
				crossFilter={sandboxCrossFilter}
				onCrossFilterSelect={(values, multi) => crossFilter.toggle(values, { multi })}
				onCrossFilterClear={handleBlankClick}
				onError={(message) => (sandboxError = message)}
				onLog={(entry) => errorSource?.report(entry)}
			/>
		{:else}
			<ECharts
				class={cn('h-full w-full flex-1', !height && 'min-h-[215px]')}
				options={stableOptions}
				group={props.connect_group}
				{renderer}
				onSeriesClick={crossFilter.canSelect ? handleSeriesClick : undefined}
				onBlankClick={crossFilter.canSelect ? handleBlankClick : undefined}
			/>
		{/if}

		<div class="absolute top-2 right-2">
			<LoaderCircle
				class="text-muted-foreground animate-spin [animation-duration:1s] {loading
					? 'opacity-100'
					: 'opacity-0'} h-4 w-4 transition-opacity duration-500"
			/>
		</div>

		<SamplingIndicator {isSampled} dataLength={rows.length} totalCount={query.count} />
	</div>
	<SandboxDiagnostics source={errorSource} surface={rendererContext.context} />
</div>
