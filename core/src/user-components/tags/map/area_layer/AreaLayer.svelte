<script lang="ts">
	import type { UserComponentProps } from '../../../types';
	import { schema } from './schema';
	import { getMapContext } from '../map-context';
	import { onMount } from 'svelte';
	import type { SQLProps } from '../../../common/sql-options';
	import { getComponentWrapperContext } from '../../../common/component-wrapper-context';
	import { getQueryInfoContext } from '../../../../query-info-context.svelte';
	import { getRepeatContext } from '../../repeat/repeat-context';
	import { getPageFiltersContext } from '../../../../page-filters-context';
	import { getInlineQueriesContext } from '../../../common/inline-queries';
	import { VariableProcessor } from '../../../../filter-variables/VariableProcessor';
	import { createResolvers } from '../../../common/use-variable-processing';
	import { getDefaultConnection } from '../../../../QueryService.context';
	import { createCrossFilterBinding } from '../../../../cross-filter/cross-filter-binding.svelte';
	import { resolveAreaLayerSqlInputs } from './sql';

	export type AreaLayerUserProps = UserComponentProps<typeof schema> & SQLProps;
	export type AreaLayerProps = AreaLayerUserProps;

	const props: AreaLayerProps = $props();

	const { getComponentId, setError } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();

	// === VARIABLE INTERPOLATION ===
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

	const resolvers = $derived(createResolvers(variableProcessor));
	const { resolveText } = $derived(resolvers);

	// Create processed props getter for the model
	const processedProps = $derived.by(() => ({
		...props,
		...resolveAreaLayerSqlInputs(props, { resolvers }),
		value_fmt: resolveText(props.value_fmt) ?? props.value_fmt,
		legend_label: resolveText(props.legend_label) ?? props.legend_label,
		data_labels: resolveText(props.data_labels) ?? props.data_labels
	}));

	const mapContext = getMapContext();

	let areaLayer: ReturnType<typeof mapContext.addAreaLayer>['areaLayer'] | undefined = $state();

	const connection = getDefaultConnection();
	const crossFilter = createCrossFilterBinding({
		enabled: () => processedProps.cross_filter,
		data: () => processedProps.data,
		connection: () => connection,
		columns: () => areaLayer?.crossFilterColumns ?? [],
		resultColumns: () => areaLayer?.query.result?.columns
	});
	$effect(() => crossFilter.register());

	onMount(() => {
		const { areaLayer: layer, removeAreaLayer } = mapContext.addAreaLayer(
			() => processedProps,
			crossFilter
		);
		areaLayer = layer;
		return removeAreaLayer;
	});

	// Highlight this layer's own selection whenever it (or the layer) changes.
	$effect(() => {
		const map = mapContext.getMap();
		if (!areaLayer || !map) return;
		void crossFilter.peerSelections;
		void areaLayer.isAddedToMap;
		areaLayer.applySelection(map);
	});

	// Register query with query info context
	$effect(() => {
		if (!areaLayer) return;
		return queryInfoContext?.registerQuery(componentId, 'area_layer', areaLayer.query, '');
	});

	// Set errors
	$effect(() => {
		if (!areaLayer) return;
		setError(areaLayer.query.error ?? undefined);
	});
</script>
