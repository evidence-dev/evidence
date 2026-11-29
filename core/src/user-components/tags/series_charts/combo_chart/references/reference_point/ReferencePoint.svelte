<script lang="ts">
	import ReferencePointDynamic from './ReferencePointDynamic.svelte';
	import ReferencePointStatic from './ReferencePointStatic.svelte';
	import type { ReferencePointProps } from './types';
	import { isDynamicReferencePoint } from './sql';

	const props: ReferencePointProps = $props();
</script>

{#if isDynamicReferencePoint(props)}
	<ReferencePointDynamic {...props} />
{:else}
	<ReferencePointStatic {...props} />
{/if}
