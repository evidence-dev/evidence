<script lang="ts">
	import type { UserComponentProps } from '../../types';
	import { schema } from './schema';
	import { Query } from '../../../Query.svelte';
	import { getDefaultConnection } from '../../../QueryService.context';
	import { getRepeatContext } from './repeat-context';
	import type { SQLQueryConfig } from '../../common/sql-options';
	import { flip } from 'svelte/animate';
	import { slide, fly } from 'svelte/transition';
	import RepeatChild from './RepeatChild.svelte';
	import { getPageFiltersContext } from '../../../page-filters-context';
	import { getInlineQueriesContext } from '../../common/inline-queries';
	import { getProjectSettingsContext } from '../../../project-settings.context';
	import { VariableProcessor } from '../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../common/use-variable-processing';
	import { setupContainerReadiness } from '../../../readiness.svelte';
	import { getPrintModeContext } from '../../../print-mode.context';
	import { getQueryInfoContext } from '../../../query-info-context.svelte';
	import { getNodeContext } from '../../Renderer/node-context';
	import { repeatSql, resolveRepeatSqlInputs, type RepeatSqlProps } from './sql';
	import { stableQueries, componentSqlEnv } from '../../component-sql';

	const props: UserComponentProps<typeof schema> = $props();

	// Setup query infrastructure
	const connection = getDefaultConnection();
	const parentRepeatFilters = getRepeatContext()?.filters;
	const pageFilters = getPageFiltersContext();
	const inlineQueries = getInlineQueriesContext();

	// === VARIABLE INTERPOLATION ===
	const variableProcessor = $derived.by(() => {
		const filterContexts = [parentRepeatFilters, pageFilters].filter(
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
			filterContexts: [parentRepeatFilters, pageFilters],
			inlineQueries
		})
	);

	// Resolved props
	const id = $derived(props.id);
	const column = $derived(resolveRepeatSqlInputs(props, env).column);
	const children = $derived(props.children);

	const keepStable = stableQueries<SQLQueryConfig>();
	const queries = $derived(keepStable(repeatSql.queries(props, env, undefined)));
	const queryConfig = $derived(queries.find((q) => q.role === 'data')?.config);
	const query = new Query(() => queryConfig, {
		connection,
		filterContexts: [parentRepeatFilters, pageFilters],
		inlineQueries,
		projectSettings: getProjectSettingsContext(),
		defaultRefreshInterval: undefined
	});

	const printing = getPrintModeContext();

	// Container readiness: creates a child scope for descendants.
	// This task completes when BOTH:
	// 1. Repeat's own query has resolved (!loading)
	// 2. All children inside all RepeatChild iterations have completed their readiness
	setupContainerReadiness('repeat', () => !query.loading);

	// Children don't exist until this query resolves, so exports must see it as pending.
	const queryInfoContext = getQueryInfoContext();
	const componentId = getNodeContext()?.tag?.id;
	$effect(() => {
		if (queryInfoContext && componentId) {
			return queryInfoContext.registerQuery(componentId, 'repeat', query);
		}
	});

	// Get query results (kept for debugging)
	const queryResults = $derived(query.result?.rows ?? []);

	// Create items from query results with stable keys
	const items = $derived.by(() => {
		return queryResults.map((row, index) => ({
			value: row.value,
			index,
			key: `${String(row.value)}#${index}`
		}));
	});
</script>

{#if children}
	{#each items as item (item.key)}
		<div
			in:slide={{ duration: printing ? 0 : 400 }}
			out:fly={{ x: -200, duration: printing ? 0 : 200 }}
			animate:flip={{ duration: printing ? 0 : 300 }}
		>
			<RepeatChild {id} value={item.value} {column} {children} />
		</div>
	{/each}
{:else}
	<div class="p-2 text-sm text-red-500">Repeat component has no children to render</div>
{/if}
