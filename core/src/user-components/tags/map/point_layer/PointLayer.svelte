<script lang="ts">
	import type { UserComponentProps } from '../../../types';
	import type { schema } from './schema';
	import { getMapContext } from '../map-context';
	import { onMount } from 'svelte';
	import type { SQLProps } from '../../../common/sql-options';
	import { getComponentWrapperContext } from '../../../common/component-wrapper-context';
	import { getQueryInfoContext } from '../../../../query-info-context.svelte';
	import { getDefaultConnection } from '../../../../QueryService.context';
	import { createCrossFilterBinding } from '../../../../cross-filter/cross-filter-binding.svelte';

	export type PointLayerUserProps = UserComponentProps<typeof schema> & SQLProps;
	export type PointLayerProps = PointLayerUserProps;

	const props: PointLayerProps = $props();

	const { getComponentId, setError } = getComponentWrapperContext();
	const componentId = $derived(getComponentId());
	const queryInfoContext = getQueryInfoContext();

	const mapContext = getMapContext();

	let pointLayer: ReturnType<typeof mapContext.addPointLayer>['pointLayer'] | undefined = $state();

	const connection = getDefaultConnection();
	const crossFilter = createCrossFilterBinding({
		enabled: () => props.cross_filter,
		data: () => props.data,
		connection: () => connection,
		columns: () => pointLayer?.crossFilterColumns ?? [],
		resultColumns: () => pointLayer?.query.result?.columns
	});
	$effect(() => crossFilter.register());

	onMount(() => {
		const { pointLayer: layer, removePointLayer } = mapContext.addPointLayer(
			() => props,
			crossFilter
		);
		pointLayer = layer;
		return removePointLayer;
	});

	// Highlight this layer's own selection whenever it (or the layer) changes.
	$effect(() => {
		const map = mapContext.getMap();
		if (!pointLayer || !map) return;
		void crossFilter.peerSelections;
		void pointLayer.isAddedToMap;
		pointLayer.applySelection(map);
	});

	// Register query with query info context
	$effect(() => {
		if (!pointLayer) return;
		return queryInfoContext?.registerQuery(componentId, 'point_layer', pointLayer.query, '');
	});

	// Set errors
	$effect(() => {
		if (!pointLayer) return;
		setError(pointLayer.query.error ?? undefined);
	});
</script>
