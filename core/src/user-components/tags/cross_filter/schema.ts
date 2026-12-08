import type { UserComponentSchema } from '../../types';

/**
 * Not an authorable tag — `registerFiltersFromAST` synthesizes one filter per
 * cross-filter group from `cross_filter=` attributes (and the frontmatter
 * `cross_filter: true` toggle). Registered as a user component so the filter
 * has a name `Filters.deserialize` can resolve on the SSR round-trip, and so
 * `{{ cross_filter }}` documents its template properties.
 */
export const schema = {
	render: 'cross_filter',
	category: 'input',
	selfClosing: true,
	undocumented: true,
	description:
		'Marks selected by clicking charts, maps and tables that have `cross_filter` enabled. Each participating component filters the others and highlights its own selection.',
	attributes: {
		id: {
			type: String,
			required: true,
			description: 'The cross-filter group id (`cross_filter`, or `cross_filter:<group>`)',
			affectsQuery: false
		},
		page_wide: {
			type: Boolean,
			required: false,
			description:
				'True when the page frontmatter enables cross-filtering for every data component',
			affectsQuery: false
		}
	},
	filterProperties: [
		{
			name: 'filter',
			defaultFor: ['sql'],
			description:
				'A complete SQL predicate matching every selected mark, for use in a custom `where`. Resolves to `1=1` with nothing selected.',
			singleValue: "region = 'West'"
		},
		{
			name: 'literal',
			defaultFor: ['text', 'column'],
			description: 'A readable summary of the selected marks, e.g. `region: West, East`.',
			singleValue: 'region: West'
		},
		{
			name: 'selected',
			description:
				'The raw selections: one entry per set of selected columns, with its data, columns and selected tuples (or brushed range).',
			singleValue: '[{"data":"orders","columns":[{"name":"region"}],"tuples":[["West"]]}]'
		}
	],
	componentWrapper: false
} as const satisfies UserComponentSchema;
