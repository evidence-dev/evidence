<script lang="ts">
	import type { UserComponentProps } from '../../types';
	import { Query } from '../../../Query.svelte';
	import { getComponentWrapperContext } from '../../common/component-wrapper-context';
	import SparklineDisplay from './SparklineDisplay.svelte';
	import { getEchartsType } from '../../common/typeConversions';
	import { schema } from './schema';
	import { getDefaultConnection } from '../../../QueryService.context';
	import type { SQLProps, SQLQueryConfig } from '../../common/sql-options';
	import { getDefaultFormatForDateGrain } from '../../common/date-options';
	import { getQueryInfoContext } from '../../../query-info-context.svelte';
	import { getRepeatContext } from '../repeat/repeat-context';
	import { getPageFiltersContext } from '../../../page-filters-context';
	import { getInlineQueriesContext } from '../../common/inline-queries';
	import { resolveCatalogTable } from '../../../metadata/resolve-table';
	import { VariableProcessor } from '../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../common/use-variable-processing';
	import { getProjectSettingsContext } from '../../../project-settings.context';
	import { getAutoRefreshContext } from '../../../auto-refresh.context.svelte';
	import { getMetricsCatalogContext } from '../../../metrics/metrics-catalog';
	import {
		createCrossFilterBinding,
		withCrossFilterProps
	} from '../../../cross-filter/cross-filter-binding.svelte';
	import { sparklineSql, resolveSparklineSqlInputs, type SparklineSqlProps } from './sql';
	import { stableQueries, componentSqlEnv } from '../../component-sql';

	const { getComponentId, setError, hasBlockingErrors } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();

	// Define the props type to include SQLProps
	type Props = UserComponentProps<typeof schema> & SQLProps;

	// Parse props with defaults
	const props: Props = $props();

	const hasValidationErrors = $derived(hasBlockingErrors());

	const connection = getDefaultConnection();
	const repeatFilters = getRepeatContext()?.filters;
	const pageFilters = getPageFiltersContext();
	const inlineQueries = getInlineQueriesContext();
	const getProjectSettings = getProjectSettingsContext();
	const projectSettings = $derived(getProjectSettings());

	// === VARIABLE INTERPOLATION ===
	const variableProcessor = $derived.by(() => {
		const filterContexts = [repeatFilters, pageFilters].filter(
			(ctx): ctx is NonNullable<typeof ctx> => ctx !== undefined
		);
		if (filterContexts.length === 0 || !inlineQueries) return null;
		return new VariableProcessor(filterContexts, inlineQueries);
	});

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
	const { resolveText } = $derived(env.resolvers);

	const sqlInputs = $derived(resolveSparklineSqlInputs(props, env));
	const metricCompiled = $derived(sqlInputs.metricCompiled);
	const tableName = $derived(sqlInputs.tableName);
	const x = $derived(sqlInputs.x);
	const type = $derived(resolveText(props.type) ?? 'line');
	const color = $derived(resolveText(props.color));
	const y_fmt = $derived(
		resolveText(props.y_fmt) ??
			(metricCompiled ? metricCompiled.columnFormats[metricCompiled.name] : undefined)
	);
	const x_fmt = $derived(resolveText(props.x_fmt));
	const fit_to_data = $derived(props.fit_to_data ?? false);
	const interactive = $derived(props.interactive ?? true);
	const date_grain = $derived(sqlInputs.date_grain);
	// Apply default format for date grains (like day of week, month of year, etc.)
	const effectiveXFmt = $derived(x_fmt ?? getDefaultFormatForDateGrain(date_grain));

	// Extract column aliases for use in chart rendering
	const xColumn = $derived(sqlInputs.xProcessed?.alias);
	const yColumn = $derived(sqlInputs.yProcessed?.alias);

	const width = 50;
	const height = 15;

	// Get metadata for column types (attached to the connection before render). Resolve the table the
	// same way charts/validation do — strip a `connection:` prefix, then case-insensitive +
	// schema-aware — so a bare/lowercase `partners` finds `PUBLIC.PARTNERS` on Snowflake.
	const metadata = connection.catalog!;
	const catalogTableName = $derived(
		tableName ? (inlineQueries?.splitConnectionPrefix(tableName).table ?? tableName) : tableName
	);
	const xColumnType = $derived(
		catalogTableName && x
			? resolveCatalogTable(metadata, catalogTableName)?.getColumn(x)?.type
			: undefined
	);

	// Determine ECharts column types
	const xEChartsType = $derived(getEchartsType(xColumnType));

	type Row = {
		x: string | number | Date | null;
		y: string | number | Date | null;
	};

	const crossFilter = createCrossFilterBinding({
		enabled: () => props.cross_filter,
		data: () => tableName,
		connection: () => connection
	});

	const keepStable = stableQueries<SQLQueryConfig>();
	const queries = $derived(
		keepStable(
			hasValidationErrors
				? []
				: sparklineSql.queries(withCrossFilterProps(props, crossFilter), env, undefined)
		)
	);
	const queryConfig = $derived(queries.find((q) => q.role === 'data')?.config);
	const autoRefreshCtx = getAutoRefreshContext();
	const query = new Query<Row>(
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
		return queryInfoContext?.registerQuery(componentId, 'sparkline', query);
	});

	// Extract the result and transform it for echarts
	let chartData = $state<Array<[string | Date, number]>>([]);
	const error = $derived(query.error);
	const loading = $derived(metadata.loading || query.loading);

	$effect(() => {
		setError(error ?? undefined);
	});

	// Process the query results
	$effect(() => {
		if (!query.result?.rows) return;
		if (!xColumn || !yColumn) return;

		// Transform the data for ECharts
		const processedData: Array<[string | Date, number]> = [];

		for (const row of query.result.rows) {
			// Use the extracted column aliases to access row data
			const rowData = row as Record<string, string | number | Date | null>;
			const xValue = rowData[xColumn];
			if (xValue === null || xValue === undefined) continue;

			// Ensure x is either a Date object or a string
			const processedXValue =
				xValue instanceof Date
					? xValue
					: typeof xValue === 'number'
						? new Date(xValue)
						: String(xValue);

			const yValue =
				typeof rowData[yColumn] === 'number'
					? rowData[yColumn]
					: Number.parseFloat(String(rowData[yColumn]));
			if (Number.isNaN(yValue)) continue;

			processedData.push([processedXValue, yValue]);
		}

		// Sort data by x-axis value if it's a date
		if (xEChartsType === 'time') {
			processedData.sort((a, b) => {
				const aDate = a[0] instanceof Date ? a[0].getTime() : new Date(String(a[0])).getTime();
				const bDate = b[0] instanceof Date ? b[0].getTime() : new Date(String(b[0])).getTime();
				return aDate - bDate;
			});
		}

		chartData = processedData;
	});
</script>

<SparklineDisplay
	{chartData}
	{type}
	{color}
	{y_fmt}
	x_fmt={effectiveXFmt}
	{fit_to_data}
	{interactive}
	{width}
	{height}
	{xEChartsType}
	{loading}
	group={props.connect_group}
/>
