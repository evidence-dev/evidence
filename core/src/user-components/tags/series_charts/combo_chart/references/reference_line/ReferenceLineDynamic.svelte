<script lang="ts">
	import { Query } from '../../../../../../Query.svelte';
	import { getDefaultConnection } from '../../../../../../QueryService.context';
	import { getRepeatContext } from '../../../../repeat/repeat-context';
	import type { SQLQueryConfig } from '../../../../../common/sql-options';
	import { stableQueries, componentSqlEnv } from '../../../../../component-sql';
	import { referenceLineSql } from './sql';
	import ReferenceLineStatic from './ReferenceLineStatic.svelte';
	import { getRowValue } from '../getRowValue';
	import type { ReferenceLineDynamicProps } from './types';
	import { getPageFiltersContext } from '../../../../../../page-filters-context';
	import { getInlineQueriesContext } from '../../../../../common/inline-queries';
	import { getProjectSettingsContext } from '../../../../../../project-settings.context';
	import { VariableProcessor } from '../../../../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../../../../common/use-variable-processing';
	import { getComboChartContext } from '../../combo-chart-context';
	import { withCrossFilterProps } from '../../../../../../cross-filter/cross-filter-binding.svelte';
	import { onMount } from 'svelte';

	const props: ReferenceLineDynamicProps = $props();
	const label = $derived(props.label);
	const x = $derived(props.x);
	const y = $derived(props.y);
	const x1 = $derived(props.x1);
	const y1 = $derived(props.y1);
	const x2 = $derived(props.x2);
	const y2 = $derived(props.y2);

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
		keepStable(referenceLineSql.queries(withCrossFilterProps(props, crossFilter), env, undefined))
	);
	const queryConfig = $derived(queries.find((q) => q.role === 'reference')?.config);
	const query = new Query(() => queryConfig, {
		connection,
		filterContexts: [repeatFilters, pageFilters],
		inlineQueries,
		projectSettings: getProjectSettingsContext(),
		defaultRefreshInterval: undefined
	});

	const MAX_ROWS = 100;
	const rows = $derived(query.result?.rows ?? []);
	const limitedRows = $derived(rows.slice(0, MAX_ROWS));

	// Register on mount, not in an $effect: registration must not re-run reactively
	const { registerChildError } = chart;
	onMount(() => registerChildError(() => query.error));
</script>

{#each limitedRows as row}
	<ReferenceLineStatic
		{...props}
		label={getRowValue(row, label)?.toString()}
		x={getRowValue(row, x)}
		y={getRowValue(row, y)}
		x1={getRowValue(row, x1)}
		y1={getRowValue(row, y1)}
		x2={getRowValue(row, x2)}
		y2={getRowValue(row, y2)}
	/>
{/each}
