<script lang="ts">
	import ReferenceLineDynamic from './ReferenceLineDynamic.svelte';
	import ReferenceLineStatic from './ReferenceLineStatic.svelte';
	import type { ReferenceLineProps } from './types';
	import { isDynamicReferenceLine } from './sql';

	const props: ReferenceLineProps = $props();
</script>

{#if isDynamicReferenceLine(props)}
	<ReferenceLineDynamic {...props} />
{:else}
	<ReferenceLineStatic {...props} />
{/if}
