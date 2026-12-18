import { WIDTH_ATTRIBUTE } from '../../common/width-attribute';
import type { UserComponentSchema } from '../../types';

export const schema = {
	render: 'json_viewer',
	category: 'ui',
	description: 'Inspect a JSON record with collapsible fields and optional text highlights.',
	keywords: ['json', 'record', 'payload', 'inspector'],
	selfClosing: true,
	attributes: {
		value: {
			type: String,
			required: true,
			description: 'JSON text. Use a filter or repeat variable to inspect a selected record.',
			supportsVariables: true,
			variableContext: 'text'
		},
		highlights: {
			type: Array,
			default: [],
			description: 'Case-sensitive literal strings to highlight within JSON string values.'
		},
		...WIDTH_ATTRIBUTE
	},
	componentWrapper: {
		display: 'block',
		width: 'full'
	},
	examples: [
		{
			title: 'Inspect an event',
			hero: true,
			example: [
				'```sql example_event',
				'select \'{"event":"review","details":{"result":"Saved for [review]"}}\' as payload',
				'```',
				'',
				'{% repeat id="event" data="example_event" column="payload" %}',
				'  {% json_viewer value="{{event}}" highlights=["[review]"] /%}',
				'{% /repeat %}'
			].join('\n')
		}
	]
} as const satisfies UserComponentSchema;
