<script lang="ts">
	import { getDefaultConnection } from '../../../../../../QueryService.context';
	import { getRepeatContext } from '../../../../repeat/repeat-context';
	import { Query } from '../../../../../../Query.svelte';
	import type { SQLQueryConfig } from '../../../../../common/sql-options';
	import { stableQueries, componentSqlEnv } from '../../../../../component-sql';
	import { referencePointSql } from './sql';
	import { getRowValue } from '../getRowValue';
	import ReferencePointStatic from './ReferencePointStatic.svelte';
	import type { ReferencePointDynamicProps } from './types';
	import { getPageFiltersContext } from '../../../../../../page-filters-context';
	import { getInlineQueriesContext } from '../../../../../common/inline-queries';
	import { getProjectSettingsContext } from '../../../../../../project-settings.context';
	import { VariableProcessor } from '../../../../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../../../../common/use-variable-processing';
	import { getComboChartContext } from '../../combo-chart-context';
	import { withCrossFilterProps } from '../../../../../../cross-filter/cross-filter-binding.svelte';
	import { onMount } from 'svelte';

	const props: ReferencePointDynamicProps = $props();
	const label = $derived(props.label);
	const x = $derived(props.x);
	const y = $derived(props.y);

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

	const chart = getComboChartContext();
	const crossFilter = chart.crossFilter?.consumerOn(() => props.data);

	const keepStable = stableQueries<SQLQueryConfig>();
	const queries = $derived(
		keepStable(referencePointSql.queries(withCrossFilterProps(props, crossFilter), env, undefined))
	);
	const queryConfig = $derived(queries.find((q) => q.role === 'reference')?.config);
	const query = new Query(() => queryConfig, {
		connection,
		filterContexts: [repeatFilters, pageFilters],
		inlineQueries,
		projectSettings: getProjectSettingsContext(),
		defaultRefreshInterval: undefined
	});

	const rows = $derived(query.result?.rows ?? []);

	// Register on mount, not in an $effect: registration must not re-run reactively
	const { registerChildError } = chart;
	onMount(() => registerChildError(() => query.error));

	const labelAxis = $derived.by(() => {
		const isX = label === x;
		const isY = label === y;
		if (isX) return 'x';
		if (isY) return 'y';
		return undefined;
	});
</script>

{#each rows as row}
	{@const x_value = getRowValue(row, x)}
	{@const y_value = getRowValue(row, y)}
	{#if typeof x_value !== 'undefined' && typeof y_value !== 'undefined'}
		<ReferencePointStatic
			{...props}
			label={getRowValue(row, label)?.toString()}
			x={x_value}
			y={y_value}
			{labelAxis}
		/>
	{/if}
{/each}
