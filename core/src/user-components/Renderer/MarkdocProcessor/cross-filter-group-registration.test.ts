// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import Markdoc from '@markdoc/markdoc';
import { Filters, type SerializedFilters } from '../../../Filters.svelte';
import { registerFiltersFromAST } from './register-filters';

function makeFilters(crossFilter?: boolean, serialized?: SerializedFilters) {
	return new Filters(
		{
			url: undefined,
			updateUrl: undefined,
			projectSettings: {} as never,
			language: undefined,
			dialect: undefined,
			crossFilter
		},
		serialized
	);
}

const salesChart = {
	tagName: 'sales_chart',
	fullPath: 'components/sales_chart',
	attributes: { group: { default: 'fallback' } },
	frontmatterErrors: []
} as never;

function register(page: string, body: string) {
	const filters = makeFilters();
	registerFiltersFromAST(
		Markdoc.parse(page),
		filters,
		{ 'components/sales_chart': Markdoc.parse(body) },
		undefined,
		undefined,
		undefined,
		{ sales_chart: salesChart }
	);
	return filters;
}

describe('cross-filter groups in custom components', () => {
	it('registers the group each usage passes to the body', () => {
		const filters = register(
			'{% sales_chart group="sales" /%}\n\n{% sales_chart group="returns" /%}\n',
			'{% bar_chart data="orders" x="state" y="sum(total)" cross_filter=$group /%}\n'
		);
		expect(filters.filterIds).toContain('cross_filter:sales');
		expect(filters.filterIds).toContain('cross_filter:returns');
	});

	it("falls back to the attribute's declared default", () => {
		const filters = register(
			'{% sales_chart /%}\n',
			'{% bar_chart data="orders" x="state" y="sum(total)" cross_filter=$group /%}\n'
		);
		expect(filters.filterIds).toContain('cross_filter:fallback');
	});

	it('still registers a literal group in the body', () => {
		const filters = register(
			'{% sales_chart /%}\n',
			'{% bar_chart data="orders" x="state" y="sum(total)" cross_filter=true /%}\n'
		);
		expect(filters.filterIds).toContain('cross_filter');
	});

	it('registers nothing when the host turns cross-filtering off', () => {
		const page =
			'---\ncross_filter: true\n---\n{% bar_chart data="orders" x="state" y="sum(total)" cross_filter="sales" /%}\n';
		const on = makeFilters();
		registerFiltersFromAST(Markdoc.parse(page), on);
		expect(on.filterIds).toEqual(['cross_filter', 'cross_filter:sales']);

		const off = makeFilters(false);
		registerFiltersFromAST(Markdoc.parse(page), off);
		expect(off.filterIds).toEqual([]);

		expect(makeFilters(false, on.toSerialized()).filterIds).toEqual([]);
	});
});
