<script lang="ts">
	import ReferenceAreaDynamic from './ReferenceAreaDynamic.svelte';
	import ReferenceAreaStatic from './ReferenceAreaStatic.svelte';
	import type { ReferenceAreaProps } from './types';
	import { isDynamicReferenceArea } from './sql';

	const props: ReferenceAreaProps = $props();
</script>

{#if isDynamicReferenceArea(props)}
	<ReferenceAreaDynamic {...props} />
{:else}
	<ReferenceAreaStatic {...props} />
{/if}
