<script lang="ts">
	import { getPageFiltersContext } from '../page-filters-context';
	import { activeCrossFilters, appliedCrossFilterChips, describeChip } from './cross-filter-chips';

	/** Static "Filtered by" line for PDF and print output, where the interactive pill is hidden. */
	let { class: className }: { class?: string } = $props();

	const pageFilters = getPageFiltersContext();
	const text = $derived(
		appliedCrossFilterChips(activeCrossFilters(pageFilters))
			.map((chip) => describeChip(chip, { maxValues: 10 }))
			.join('; ')
	);
</script>

{#if text}
	<div class={['not-prose text-muted-foreground text-sm', className]} data-cross-filter-summary>
		<span class="font-medium">Filtered by:</span>
		{text}
	</div>
{/if}
