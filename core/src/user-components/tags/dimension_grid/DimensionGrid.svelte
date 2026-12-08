<script lang="ts">
	import type { UserComponentProps } from '../../types';
	import { schema } from './schema';
	import { Query } from '../../../Query.svelte';
	import { getDefaultConnection } from '../../../QueryService.context';
	import { getRepeatContext } from '../repeat/repeat-context';
	import { getQueryInfoContext } from '../../../query-info-context.svelte';
	import { getComponentWrapperContext } from '../../common/component-wrapper-context';
	import { getPageFiltersContext } from '../../../page-filters-context';
	import { getInlineQueriesContext } from '../../common/inline-queries';
	import {
		createCrossFilterBinding,
		withCrossFilterProps
	} from '../../../cross-filter/cross-filter-binding.svelte';
	import { resolveCatalogTable } from '../../../metadata/resolve-table';
	import { setupRenderReadiness } from '../../../readiness.svelte';
	import { getProjectSettingsContext } from '../../../project-settings.context';
	import { DEFAULT_PROJECT_SETTINGS } from '../../interfaces/project-settings';
	import { VariableProcessor } from '../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../common/use-variable-processing';
	import { extract } from 'runed';
	import type { Catalog } from '../../../connection';
	import { getInlineQueryMetadataContext } from '../../../metadata/inline-query-metadata.svelte';
	import DimensionCut, { type DimensionQueryRow } from './DimensionCut.svelte';
	import type { DimensionGridFilter } from './DimensionGridFilter.svelte';
	import { Label } from '../../../shadcn/components/ui/label';
	import { dimensionGridSql, detectDimensions, type DimensionGridSqlProps } from './sql';
	import { stableQueries, componentSqlEnv } from '../../component-sql';
	import { untrack } from 'svelte';

	const props: UserComponentProps<typeof schema> = $props();

	const { getComponentId, hasBlockingErrors, setError } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();

	const connection = getDefaultConnection();
	const repeatFilters = getRepeatContext()?.filters;
	const pageFilters = getPageFiltersContext();
	const inlineQueries = getInlineQueriesContext();
	const projectSettings = getProjectSettingsContext();

	// Metadata contexts for dimension auto-detection
	let metadata: Catalog | undefined;
	let inlineQueryMetadata: ReturnType<typeof getInlineQueryMetadataContext> | undefined;

	try {
		metadata = connection.catalog;
	} catch {
		// Context may not be available
	}

	try {
		inlineQueryMetadata = getInlineQueryMetadataContext();
	} catch {
		// Context may not be available
	}

	// Variable interpolation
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
			inlineQueries,
			tableColumns
		})
	);
	const { resolveText } = $derived(env.resolvers);

	// Resolved props
	const id = $derived(props.id);
	const table = $derived(resolveText(props.data));
	const metricLabel = $derived(resolveText(props.metric_label));
	const fmt = $derived(resolveText(props.fmt));
	const multiple = $derived(props.multiple ?? true);
	const title = $derived(resolveText(props.title));
	const subtitle = $derived(resolveText(props.subtitle));

	// Get filter instance
	let filter: DimensionGridFilter | undefined = $derived(
		id ? (pageFilters?.get(id) as DimensionGridFilter | undefined) : undefined
	);

	const hasValidationErrors = $derived(hasBlockingErrors());

	// The catalog's columns for `data`, for auto-detecting dimensions. Resolve like
	// charts/validation — strip a `connection:` prefix, then case-insensitive + schema-aware —
	// so auto-detecting dimensions from a bare lowercase `partners` finds `PUBLIC.PARTNERS` on
	// Snowflake (else the grid renders empty).
	function tableColumns(table: string) {
		const catalogTableName = inlineQueries?.splitConnectionPrefix(table).table ?? table;
		const tableMetadata =
			(metadata ? resolveCatalogTable(metadata, catalogTableName) : undefined) ??
			inlineQueryMetadata?.getTable(catalogTableName);
		return tableMetadata?.columns;
	}

	// Auto-detect dimensions from metadata if not explicitly provided
	const detectedDimensions = $derived(detectDimensions(props.dimensions, table, tableColumns));

	// Update filter attributes with detected dimensions
	$effect(() => {
		if (filter && detectedDimensions.length > 0) {
			untrack(() => {
				filter!.attributes._dimensionColumns = detectedDimensions;
			});
		}
	});

	const crossFilter = createCrossFilterBinding({
		enabled: () => props.cross_filter,
		data: () => table,
		connection: () => connection
	});

	const keepStable = stableQueries<string>();
	const queries = $derived(
		keepStable(
			hasValidationErrors
				? []
				: dimensionGridSql.queries(withCrossFilterProps(props, crossFilter), env, filter?.value)
		)
	);

	// Build SQL query for a single dimension
	function buildDimensionQuery(dimension: string): string | undefined {
		return queries.find((q) => q.role === `dimension:${dimension}`)?.config;
	}

	// Create queries for each dimension
	// We store the queries in a reactive map that updates when dimensions change
	type DimensionQueryInfo = {
		query: Query<DimensionQueryRow>;
		dimension: string;
	};

	let dimensionQueryInfos: DimensionQueryInfo[] = $state([]);

	// Update queries when dimensions change
	$effect(() => {
		if (hasValidationErrors || !table || detectedDimensions.length === 0) {
			dimensionQueryInfos = [];
			return;
		}

		// Create new query instances for each dimension
		const newQueryInfos: DimensionQueryInfo[] = detectedDimensions.map((dimension) => {
			const query = new Query<DimensionQueryRow>(() => buildDimensionQuery(dimension), {
				connection,
				filterContexts: [repeatFilters, pageFilters],
				inlineQueries,
				projectSettings,
				defaultRefreshInterval: undefined
			});
			return { query, dimension };
		});

		dimensionQueryInfos = newQueryInfos;
	});

	// Combine SQL from all dimension queries for display in ComponentConsole
	const combinedSql = $derived.by(() => {
		const parts = dimensionQueryInfos.flatMap(({ query, dimension }) =>
			query.sql ? [{ sql: query.sql, dimension }] : []
		);

		if (parts.length === 0) return undefined;
		if (parts.length === 1) return parts[0].sql;

		return parts.map((p) => `-- dimension: ${p.dimension}\n${p.sql.trimEnd()};`).join('\n\n');
	});

	// Merge per-dimension results so the console and page-level export see every dimension,
	// not just the last one registered
	const combinedQueryResult = $derived.by(() => {
		const withRows = dimensionQueryInfos.filter(({ query }) => query.result?.rows?.length);

		return {
			rows: withRows.flatMap(({ query, dimension }) =>
				(query.result?.rows ?? []).map((row) => ({ dimension, ...row }))
			),
			columns:
				withRows.length > 0
					? [{ name: 'dimension', jsType: 'string' }, ...(withRows[0].query.result?.columns ?? [])]
					: [],
			error: queryErrors.length > 0 ? queryErrors.join('\n') : undefined
		};
	});

	// Register queries with query info context
	$effect(() => {
		if (!queryInfoContext || dimensionQueryInfos.length === 0) return;

		if (dimensionQueryInfos.length === 1) {
			const { query, dimension } = dimensionQueryInfos[0];
			return queryInfoContext.registerQuery(
				componentId,
				'dimension_grid',
				query,
				`${title ?? 'Dimension Grid'} - ${dimension}`
			);
		}

		const combinedQuery = {
			result: combinedQueryResult,
			loading: loading,
			sql: combinedSql
		} as unknown as Parameters<typeof queryInfoContext.registerQuery>[2];

		return queryInfoContext.registerQuery(componentId, 'dimension_grid', combinedQuery, title);
	});

	// Loading state - true if any dimension query is loading
	const loading = $derived(dimensionQueryInfos.some(({ query }) => query.loading));

	// Error handling - collect errors from all queries
	const queryErrors = $derived.by(() => {
		const errors: string[] = [];
		for (const { query, dimension } of dimensionQueryInfos) {
			if (query.error) {
				errors.push(`${dimension}: ${query.error}`);
			}
		}
		return errors;
	});

	$effect(() => {
		if (queryErrors.length > 0) {
			setError(queryErrors.join('; '));
		} else {
			setError(undefined);
		}
	});

	setupRenderReadiness('dimension_grid', () => !loading);

	// Handle selection toggle
	function handleToggle(dimension: string, value: string) {
		filter?.toggleValue(dimension, value, multiple);
	}

	// Handle clear for a dimension
	function handleClear(dimension: string) {
		filter?.clearDimension(dimension);
	}
</script>

{#if title || subtitle}
	<div class="mb-3">
		{#if title}
			<Label class="text-base font-medium">{title}</Label>
		{/if}
		{#if subtitle}
			<p class="text-muted-foreground text-sm">{subtitle}</p>
		{/if}
	</div>
{/if}

{#if filter && detectedDimensions.length > 0}
	<div class="@container">
		<div class="no-scrollbar flex flex-nowrap overflow-auto select-none @min-[640px]:flex-wrap">
			{#each dimensionQueryInfos as { query, dimension } (dimension)}
				<DimensionCut
					{dimension}
					rows={query.result?.rows ?? []}
					selectedValues={filter.getDimensionValue(dimension)}
					{metricLabel}
					{fmt}
					onToggle={(value) => handleToggle(dimension, value)}
					onClear={() => handleClear(dimension)}
				/>
			{/each}
		</div>
	</div>
{:else if !filter}
	<div class="text-muted-foreground text-sm">
		Filter not registered. Ensure the component has an id.
	</div>
{:else}
	<div class="text-muted-foreground text-sm">
		No dimensions detected. Provide explicit dimensions or ensure the table has string columns.
	</div>
{/if}
