import { findClosestMatch } from '../../utils/findClosestMatch';
import {
	CrossFilter,
	crossFilterGroupOf,
	crossFilterIdForGroup,
	DEFAULT_CROSS_FILTER_ID,
	isReservedCrossFilterId
} from '../../cross-filter/CrossFilter.svelte';
import type { Filters } from '../../Filters.svelte';
import { isValidationContext, type Validator } from './types';
import { isArrayOf } from './utils/isArrayOf';
import type { Config, Node, ValidationError } from '@markdoc/markdoc';

export const filtersExist =
	(filtersAttribute: string): Validator =>
	(node, config, context) => {
		// Standard validation setup
		if (!isValidationContext(context)) return [];
		const filtersContext = context.filters;
		if (!filtersContext) return [];

		const filters = node.attributes[filtersAttribute];
		if (!isArrayOf(filters, 'string')) return [];

		// Extract IDs from parent repeat tags
		const parentRepeatIds: string[] = [];
		config?.validation?.parents?.forEach((parent) => {
			if (parent.type === 'tag' && parent.tag === 'repeat' && parent.attributes?.id) {
				parentRepeatIds.push(parent.attributes.id);
			}
		});

		const errors: ValidationError[] = [];

		// Check each filter
		filters.forEach((filterId) => {
			// Skip if it's from a parent repeat
			if (parentRepeatIds.includes(filterId)) return;

			if (isReservedCrossFilterId(filterId)) {
				errors.push({
					id: 'cross-filter-in-filters',
					level: 'warning',
					message: `${filtersAttribute}: "${filterId}" ${reservedIdAdvice(node, config, filtersContext, filterId)}`,
					location: node.location
				});
				return;
			}

			const filter = filtersContext.get(filterId);

			if (!filter) {
				// Filter doesn't exist - use improved error handling with suggestions
				const availableFilters = [...parentRepeatIds, ...filtersContext.filterIds];
				let message = `${filtersAttribute}: Filter "${filterId}" does not exist`;

				const bestMatch = findClosestMatch(filterId, availableFilters);
				if (bestMatch) {
					message = `${message}. Did you mean "${bestMatch}"?`;
				}

				errors.push({
					id: 'invalid-filter',
					level: 'error',
					message,
					location: node.location
				});
			} else if (filter.queryOnly) {
				// Filter exists but is not allowed in filter props
				errors.push({
					id: 'invalid-filter',
					level: 'error',
					message: `This filter can only be referenced in queries.`,
					location: node.location
				});
			}
		});

		return errors;
	};

/** The component's cross-filter group id, or `undefined` when it takes no part. */
function crossFilterGroupId(node: Node, filtersContext: Filters): string | undefined {
	const attr = node.attributes?.cross_filter;
	if (attr === true || (typeof attr === 'string' && attr.length > 0)) {
		return crossFilterIdForGroup(attr);
	}
	if (attr === false) return undefined;
	const pageFilter = filtersContext.get(DEFAULT_CROSS_FILTER_ID);
	return pageFilter instanceof CrossFilter && pageFilter.pageWide
		? DEFAULT_CROSS_FILTER_ID
		: undefined;
}

// Listing the cross-filter never does anything; the advice depends on whether the component already follows it.
function reservedIdAdvice(
	node: Node,
	config: Config | undefined,
	filtersContext: Filters,
	filterId: string
): string {
	const tag = node.tag ?? 'this component';
	if (!config?.tags?.[node.tag ?? '']?.attributes?.cross_filter) {
		return `is ignored here because ${tag} doesn't take part in cross-filtering.`;
	}
	const current = crossFilterGroupId(node, filtersContext);
	if (current === filterId) {
		return 'is redundant here: cross-filter selections already filter this component.';
	}
	const group = crossFilterGroupOf(filterId);
	const attribute = group ? `cross_filter="${group}"` : 'cross_filter=true';
	if (current !== undefined) {
		return `is ignored here; this component follows "${current}". Set ${attribute} to follow "${filterId}" instead.`;
	}
	return `is ignored here; add ${attribute} to filter this component by cross-filter selections.`;
}
