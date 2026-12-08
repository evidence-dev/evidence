import type { ValidationError } from '@markdoc/markdoc';
import { CrossFilter, DEFAULT_CROSS_FILTER_ID } from '../../cross-filter/CrossFilter.svelte';
import { isValidationContext, type Validator } from './types';

// `cross_filter_columns` never enables cross-filtering, so on a non-participating component it would silently do nothing.
export const crossFilterColumnsRequireCrossFilter: Validator = (node, _config, context) => {
	const columns = node.attributes?.cross_filter_columns;
	if (!Array.isArray(columns) || columns.length === 0) return [];

	const attr = node.attributes?.cross_filter;
	if (attr === true || (typeof attr === 'string' && attr.length > 0)) return [];

	if (attr !== false && isValidationContext(context) && context.filters) {
		const pageFilter = context.filters.get(DEFAULT_CROSS_FILTER_ID);
		if (pageFilter instanceof CrossFilter && pageFilter.pageWide) return [];
	}

	const errors: ValidationError[] = [
		{
			id: 'cross-filter-columns-without-cross-filter',
			level: 'warning',
			message:
				attr === false
					? 'cross_filter_columns has no effect because cross_filter=false opts this component out.'
					: 'cross_filter_columns has no effect until cross-filtering is on: add cross_filter=true here or cross_filter: true to the page frontmatter.',
			location: node.location
		}
	];
	return errors;
};
