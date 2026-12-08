import type { ValidationError } from '@markdoc/markdoc';
import { processColumnExpression } from '../common/sql-expression-utils';
import { isValidationContext, resolveDialect, type Validator } from './types';

// A name outside the component's dimensions makes clicks select nothing; checkable only while those dimensions are literal.
export const crossFilterColumnsAreDimensions =
	(attributes: readonly string[]): Validator =>
	(node, _config, context) => {
		const wanted = node.attributes?.cross_filter_columns;
		if (!Array.isArray(wanted) || wanted.length === 0) return [];

		const expressions: string[] = [];
		const tags = [node, ...[...node.walk()].filter((child) => child.type === 'tag')];
		for (const tag of tags) {
			for (const attribute of attributes) {
				for (const value of [tag.attributes?.[attribute]].flat()) {
					// A variable or template resolves at render time, so the dimensions aren't known here.
					if (typeof value === 'object' && value !== null) return [];
					if (typeof value !== 'string') continue;
					if (value.includes('{{')) return [];
					expressions.push(value);
				}
			}
		}

		const dialect = isValidationContext(context) ? resolveDialect(context) : undefined;
		const dateGrain =
			typeof node.attributes?.date_grain === 'string' ? node.attributes.date_grain : undefined;
		const known = new Set<string>();
		for (const value of expressions) {
			for (const grain of [undefined, dateGrain]) {
				const processed = processColumnExpression({ value, dateGrain: grain }, dialect);
				if (processed.hasAgg) continue;
				known.add(value);
				known.add(processed.alias);
			}
		}
		// No literal dimensions: the component selects on its query's result columns.
		if (known.size === 0) return [];

		const unknown = wanted.filter((name) => typeof name === 'string' && !known.has(name));
		if (unknown.length === 0) return [];
		const errors: ValidationError[] = [
			{
				id: 'cross-filter-columns-not-dimensions',
				level: 'warning',
				message: `cross_filter_columns ${unknown.map((n) => `"${n}"`).join(', ')} ${unknown.length === 1 ? 'is not a dimension' : 'are not dimensions'} of this component (${[...known].map((n) => `"${n}"`).join(', ')}), so clicks on it will not select anything.`,
				location: node.location
			}
		];
		return errors;
	};
