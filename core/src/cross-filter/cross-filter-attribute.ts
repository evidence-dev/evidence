import { z } from 'zod';
import type { UserComponentAttribute } from '../user-components/types';
import { ZodAttribute } from '../user-components/common/zod-attribute';

export const CROSS_FILTER_ATTRIBUTE = {
	cross_filter: {
		type: [Boolean, String],
		required: false,
		description:
			'Enable cross-filtering: clicking a mark filters the other cross-filter components on the page and highlights the selection here. Use a string to scope to a named group, or false to opt out of a page-wide `cross_filter: true` frontmatter setting.',
		affectsQuery: true
	}
} as const satisfies Record<string, UserComponentAttribute>;

export type CrossFilterAttributeValue = boolean | string | undefined;

export const CROSS_FILTER_COLUMNS_ATTRIBUTE = {
	cross_filter_columns: {
		type: ZodAttribute.create(z.array(z.string().min(1)).optional()),
		required: false,
		description:
			'Which of this component\'s dimension columns a click selects when cross-filtering is on, e.g. `["state", "product"]`. Defaults to all of them — a table row selects on every dimension column, a stacked bar segment on its category and series. Does not enable cross-filtering by itself; use `cross_filter` or the page setting for that.',
		affectsQuery: false
	}
} as const satisfies Record<string, UserComponentAttribute>;
