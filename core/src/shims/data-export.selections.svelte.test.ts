// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Filter, FilterDeps } from '../Filter.svelte';
import type { Filters } from '../Filters.svelte';
import { DropdownFilter } from '../user-components/tags/dropdown/DropdownFilter.svelte';
import { PeriodFilter } from '../user-components/tags/workflow_period/PeriodFilter.svelte';
import { RangeCalendarFilter } from '../user-components/tags/range_calendar/RangeCalendarFilter.svelte';
import { TextInputFilter } from '../user-components/tags/text_input/TextInputFilter.svelte';
import { ToggleFilter } from '../user-components/tags/toggle/ToggleFilter.svelte';
import Markdoc, { type RenderableTreeNode } from '@markdoc/markdoc';
import { process } from '../user-components/Renderer/MarkdocProcessor/process-markdoc';
import { InlineQueries } from '../user-components/common/inline-queries';
import { getExcelExportNames, referencedInputIds, selectionLabels } from './data-export';

const deps: FilterDeps = {
	url: undefined,
	updateUrl: undefined,
	// Mid-August 2026: July is the newest complete month.
	projectSettings: { computedDefaultDateRangeEnd: '2026-08-14' } as never,
	dialect: undefined,
	language: undefined
};

function make<T extends Filter>(
	Class: new (init: never, deps: FilterDeps) => T,
	id: string,
	userComponentName: string,
	attributes: Record<string, unknown> = {},
	filterDeps: FilterDeps = deps
): T {
	return new Class({ id, userComponentName, attributes } as never, filterDeps);
}

function page(...filters: Filter[]): Pick<Filters, 'filterIds' | 'get'> {
	const byId = new Map(filters.map((filter) => [filter.id, filter]));
	return { filterIds: [...byId.keys()], get: (id) => byId.get(id) };
}

function textInput(id: string, value = id) {
	return make(TextInputFilter, id, 'text_input', { initial_value: value });
}

describe('selectionLabels', () => {
	it('lists the period and the dropdown selection by their display labels', () => {
		const category = make(DropdownFilter, 'category', 'dropdown', {
			_combinedOptions: [{ value: 'elec', label: 'Electronics' }]
		});
		category.value = 'elec';
		const period = make(PeriodFilter, 'period', 'period_selector', { grain: 'month' });

		expect(selectionLabels(page(period, category))).toEqual(['Jul 2026', 'Electronics']);
	});

	it('skips inputs with nothing selected and inputs without a readable selection', () => {
		const dates = make(RangeCalendarFilter, 'dates', 'range_calendar');
		dates.value = { range: 'all time' };

		expect(
			selectionLabels(
				page(
					make(DropdownFilter, 'category', 'dropdown'),
					textInput('search', '  '),
					dates,
					make(ToggleFilter, 'details', 'toggle', { initial_value: true })
				)
			)
		).toEqual([]);
	});

	it('names date ranges the way the calendar does, in the page language', () => {
		const preset = make(RangeCalendarFilter, 'preset', 'range_calendar');
		preset.value = { range: 'last 30 days' };
		const french = make(
			RangeCalendarFilter,
			'french',
			'range_calendar',
			{},
			{
				...deps,
				language: 'fr'
			}
		);
		french.value = { range: 'last 30 days' };
		const custom = make(RangeCalendarFilter, 'custom', 'range_calendar');
		custom.value = { range: '2026-01-01 to 2026-03-31' };

		expect(selectionLabels(page(preset, french, custom))).toEqual([
			'Last 30 Days',
			'30 derniers jours',
			'2026-01-01 to 2026-03-31'
		]);
	});

	it('names a custom range by its label', () => {
		const fiscal = make(RangeCalendarFilter, 'fiscal', 'range_calendar', {
			custom_ranges: [{ label: 'FY2025', range: '2025-02-01 to 2026-01-31' }]
		});
		fiscal.value = { range: '2025-02-01 to 2026-01-31' };

		expect(selectionLabels(page(fiscal))).toEqual(['FY2025']);
	});

	it('orders inputs as they appear on the page, then any that are not rendered', () => {
		const filters = page(textInput('main_a'), textInput('main_b'), textInput('from_partial'));

		expect(selectionLabels(filters, { renderedOrder: ['from_partial', 'main_b'] })).toEqual([
			'from_partial',
			'main_b',
			'main_a'
		]);
	});

	it('keeps the repeat values the component renders in, after the page selections', () => {
		const filters = page(textInput('a'), textInput('b'), textInput('c'));

		expect(selectionLabels(filters, { repeatValues: ['Acme', 2026, { not: 'a label' }] })).toEqual([
			'a',
			'Acme',
			'2026'
		]);
	});

	it('caps the count and shortens long multi-selections', () => {
		const companies = make(DropdownFilter, 'companies', 'dropdown', { multiple: true });
		companies.value = ['Home Appliances', 'Office Supplies', 'Sporting Goods', 'Toys'];

		expect(
			selectionLabels(page(companies, textInput('a'), textInput('b'), textInput('c')))
		).toEqual(['Home Appliances, Office Supplies, Sport…', 'a', 'b']);
	});
});

describe('selectionLabels restricted to the inputs a component reads', () => {
	it('names only the listed inputs', () => {
		const filters = page(textInput('category', 'Electronics'), textInput('region', 'EMEA'));

		expect(selectionLabels(filters, { inputIds: new Set(['category']) })).toEqual(['Electronics']);
		expect(selectionLabels(filters, { inputIds: new Set() })).toEqual([]);
	});
});

describe('selectionLabels with the component title', () => {
	it('leaves out selections the title already names, as whole words', () => {
		const filters = page(
			textInput('period', 'Jul 2026'),
			textInput('category', 'electronics'),
			textInput('country', 'US')
		);

		expect(selectionLabels(filters, { title: 'Sales for Electronics' })).toEqual([
			'Jul 2026',
			'US'
		]);
		expect(
			selectionLabels(filters, { title: 'Business Units', inputIds: new Set(['country']) })
		).toEqual(['US']);
	});

	it('fills the freed slots with the next selections', () => {
		const filters = page(
			textInput('channel', 'Online'),
			textInput('category', 'Electronics'),
			textInput('period', 'Jul 2026'),
			textInput('region', 'EMEA')
		);

		expect(selectionLabels(filters, { title: 'Online Electronics sales, Jul 2026' })).toEqual([
			'EMEA'
		]);
	});
});

describe('referencedInputIds', () => {
	function componentTag(markdown: string, name: string): RenderableTreeNode {
		let found: RenderableTreeNode | undefined;
		const visit = (node: RenderableTreeNode) => {
			if (!Markdoc.Tag.isTag(node)) return;
			if (node.name === name && !found) found = node;
			node.children.forEach(visit);
		};
		visit(process(markdown).tree);
		if (!found) throw new Error(`no ${name} tag in the processed tree`);
		return found;
	}

	it('reads filters lists, attribute references, child tags and the data query', () => {
		const inlineQueries = new InlineQueries({ filterContexts: [] });
		inlineQueries.set('base', `select * from orders where category = {{category.selected}}`);
		inlineQueries.set('orders', `select * from {{base}} where region = {{region.selected}}`);
		const tag = componentTag(
			`{% table data="orders" where="date {{period.between}}" filters=["channel"] %}
{% dimension value="name" title="{{grain.literal}} name" /%}
{% /table %}`,
			'table'
		);

		expect([...referencedInputIds(tag, inlineQueries)]).toEqual(
			expect.arrayContaining(['category', 'channel', 'grain', 'period', 'region'])
		);
	});

	it('finds nothing for a component no input feeds', () => {
		const tag = componentTag(`{% table data="orders" /%}`, 'table');

		expect(referencedInputIds(tag, new InlineQueries({ filterContexts: [] })).size).toBe(0);
	});
});

describe('getExcelExportNames with selections', () => {
	it('appends selections to the filename but not the worksheet name', () => {
		expect(
			getExcelExportNames({
				title: 'Sales',
				fallbackFilename: 'table_data',
				selections: ['Jul 2026', 'Electronics']
			})
		).toEqual({ filename: 'Sales – Jul 2026 – Electronics', worksheetName: 'Sales' });
	});

	it('appends selections to the fallback filename', () => {
		expect(
			getExcelExportNames({ fallbackFilename: 'table_data', selections: ['Electronics'] })
		).toEqual({ filename: 'table_data – Electronics', worksheetName: 'Data' });
	});
});
