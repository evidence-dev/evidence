<script lang="ts">
	import { getDefaultConnection } from '../../../../../../QueryService.context';
	import { getRepeatContext } from '../../../../repeat/repeat-context';
	import { Query } from '../../../../../../Query.svelte';
	import type { SQLQueryConfig } from '../../../../../common/sql-options';
	import { stableQueries, componentSqlEnv } from '../../../../../component-sql';
	import { referenceAreaSql } from './sql';
	import { getRowValue } from '../getRowValue';
	import ReferenceAreaStatic from './ReferenceAreaStatic.svelte';
	import type { ReferenceAreaDynamicProps } from './types';
	import { getPageFiltersContext } from '../../../../../../page-filters-context';
	import { getInlineQueriesContext } from '../../../../../common/inline-queries';
	import { getProjectSettingsContext } from '../../../../../../project-settings.context';
	import { VariableProcessor } from '../../../../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../../../../common/use-variable-processing';
	import { getComboChartContext } from '../../combo-chart-context';
	import { withCrossFilterProps } from '../../../../../../cross-filter/cross-filter-binding.svelte';
	import { onMount } from 'svelte';

	const props: ReferenceAreaDynamicProps = $props();
	const label = $derived(props.label);
	const x_min = $derived(props.x_min);
	const x_max = $derived(props.x_max);
	const y_min = $derived(props.y_min);
	const y_max = $derived(props.y_max);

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
		keepStable(referenceAreaSql.queries(withCrossFilterProps(props, crossFilter), env, undefined))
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
</script>

{#each rows as row}
	<ReferenceAreaStatic
		{...props}
		label={getRowValue(row, label)?.toString()}
		x_min={getRowValue(row, x_min)}
		x_max={getRowValue(row, x_max)}
		y_min={getRowValue(row, y_min)}
		y_max={getRowValue(row, y_max)}
	/>
{/each}
