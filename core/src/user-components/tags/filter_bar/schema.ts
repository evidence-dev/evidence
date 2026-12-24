import { CROSS_FILTERING_DOCS_SECTION } from '../../common/cross-filtering-docs-section';
import type { UserComponentSchema } from '../../types';

export const schema = {
	render: 'filter_bar',
	category: 'input',
	description: 'Renders a floating bar of filters at the top or bottom of your page',
	extraDocsSections: [CROSS_FILTERING_DOCS_SECTION],
	selfClosing: false,
	attributes: {},
	allowedChildren: [
		'dropdown',
		'table_filter',
		'date_grain_selector',
		'comparison_selector',
		'range_calendar',
		'button_group',
		'period_selector',
		'toggle',
		'text_input',
		'slider'
	],
	componentWrapper: false
} as const satisfies UserComponentSchema;
