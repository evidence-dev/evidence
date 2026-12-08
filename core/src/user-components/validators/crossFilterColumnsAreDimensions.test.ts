import { describe, expect, it } from 'vitest';
import Markdoc from '@markdoc/markdoc';
import { crossFilterColumnsAreDimensions } from './crossFilterColumnsAreDimensions';

const tag = (source: string) => {
	const document = Markdoc.parse(source);
	return [...document.walk()].find((n) => n.type === 'tag')!;
};
const chart = crossFilterColumnsAreDimensions(['x', 'y', 'series']);
const table = crossFilterColumnsAreDimensions(['dimensions', 'measures', 'value']);
const run = (validator: typeof chart, source: string) => validator(tag(source), {}, undefined);

describe('crossFilterColumnsAreDimensions', () => {
	it('accepts the chart’s own dimensions, including a date-grained x', () => {
		expect(
			run(
				chart,
				'{% bar_chart data="orders" x="month" y="sum(revenue)" series="product" cross_filter_columns=["product"] /%}'
			)
		).toEqual([]);
		expect(
			run(
				chart,
				'{% bar_chart data="orders" x="order_date" date_grain="month" y="sum(revenue)" cross_filter_columns=["order_date"] /%}'
			)
		).toEqual([]);
	});

	it('warns for a name that is not a dimension, including an aggregate', () => {
		const [error] = run(
			chart,
			'{% bar_chart data="orders" x="month" y="sum(revenue)" series="product" cross_filter_columns=["nope"] /%}'
		);
		expect(error.level).toBe('warning');
		expect(error.message).toContain('"nope"');
		expect(error.message).toContain('"month"');
		expect(
			run(
				chart,
				'{% bar_chart data="orders" x="month" y="sum(revenue)" cross_filter_columns=["sum(revenue)"] /%}'
			)
		).toHaveLength(1);
	});

	it('reads table dimensions from child tags and skips plain tables', () => {
		const withDimensions = `{% table data="orders" cross_filter_columns=["state"] %}
{% dimension value="state" /%}
{% measure value="sum(revenue)" /%}
{% /table %}`;
		expect(run(table, withDimensions)).toEqual([]);
		expect(run(table, withDimensions.replace('["state"]', '["product"]'))).toHaveLength(1);
		// A plain table selects on its result columns, which only the query knows.
		expect(run(table, '{% table data="orders" cross_filter_columns=["anything"] /%}')).toEqual([]);
	});

	it('skips dimensions that only resolve at render time', () => {
		expect(
			run(
				chart,
				'{% bar_chart data="orders" x="{{ grain_picker }}" y="sum(revenue)" cross_filter_columns=["month"] /%}'
			)
		).toEqual([]);
		expect(
			run(
				chart,
				'{% bar_chart data="orders" x=$dim y="sum(revenue)" cross_filter_columns=["month"] /%}'
			)
		).toEqual([]);
	});
});
