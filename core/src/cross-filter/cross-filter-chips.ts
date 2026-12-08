import type { Filters } from '../Filters.svelte';
import { CrossFilter, crossFilterGroupOf } from './CrossFilter.svelte';
import type { CrossFilterSelection } from './cross-filter-values';
import { describeSelection, withGroupLabel, type DescribeOptions } from './describe';

export type CrossFilterChip = {
	filter: CrossFilter;
	selection: CrossFilterSelection;
	group: string | undefined;
};

/** Every cross-filter group on the page that has a selection. */
export function activeCrossFilters(pageFilters: Filters | undefined): CrossFilter[] {
	if (!pageFilters) return [];
	const found: CrossFilter[] = [];
	for (const id of pageFilters.filterIds) {
		const filter = pageFilters.get(id);
		if (filter instanceof CrossFilter && filter.hasSelections) found.push(filter);
	}
	return found;
}

// A selection no component here can apply (carried from another page, or a stale link) stays in the URL but isn't listed.
export function appliedCrossFilterChips(filters: readonly CrossFilter[]): CrossFilterChip[] {
	return filters.flatMap((filter) =>
		filter.selections
			.filter((selection) => filter.isApplied(selection))
			.map((selection) => ({ filter, selection, group: crossFilterGroupOf(filter.id) }))
	);
}

export function describeChip(chip: CrossFilterChip, options?: DescribeOptions): string {
	return withGroupLabel(describeSelection(chip.selection, options), chip.group);
}
