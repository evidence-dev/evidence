// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Config, Node } from '@markdoc/markdoc';
import { Filters } from '../../Filters.svelte';
import { CrossFilter } from '../../cross-filter/CrossFilter.svelte';
import { ClickHouseDialect } from '../../sql-dialect';
import { filtersExist } from './filterExists';
import { schema as downloadSchema } from '../tags/download/schema';
import { schema as repeatSchema } from '../tags/repeat/schema';

const filters = new Filters({
	url: undefined,
	updateUrl: undefined,
	projectSettings: undefined,
	language: undefined,
	dialect: () => new ClickHouseDialect()
});
filters.create(
	{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: {} },
	CrossFilter
);
const context = { metadata: undefined, inlineQueries: undefined, filters };
const config = { tags: { download: downloadSchema, repeat: repeatSchema } } as unknown as Config;

const validate = (tag: string, ids: string[], attributes: Record<string, unknown> = {}) =>
	filtersExist('filters')(
		{ tag, attributes: { ...attributes, filters: ids } } as unknown as Node,
		config,
		context
	);

describe('filtersExist and the reserved cross-filter ids', () => {
	it('warns, without blocking the component, that a listed cross-filter id is ignored', () => {
		const [warning, ...rest] = validate('download', ['cross_filter']);
		expect(rest).toEqual([]);
		expect(warning.level).toBe('warning');
		expect(warning.message).toContain('add cross_filter=true');

		expect(validate('download', ['cross_filter:sales'])[0].message).toContain(
			'add cross_filter="sales"'
		);
	});

	it('calls the id redundant when the component already follows that group', () => {
		expect(validate('download', ['cross_filter'], { cross_filter: true })[0].message).toContain(
			'redundant'
		);
		expect(
			validate('download', ['cross_filter:sales'], { cross_filter: 'sales' })[0].message
		).toContain('redundant');
	});

	it('names the group the component follows when a different one is listed', () => {
		const [warning] = validate('download', ['cross_filter'], { cross_filter: 'sales' });
		expect(warning.message).toContain('follows "cross_filter:sales"');
		expect(warning.message).toContain('Set cross_filter=true');
	});

	it('reads page-wide cross-filtering as already following the default group', () => {
		const pageWide = new Filters({
			url: undefined,
			updateUrl: undefined,
			projectSettings: undefined,
			language: undefined,
			dialect: () => new ClickHouseDialect()
		});
		pageWide.create(
			{ id: 'cross_filter', userComponentName: 'cross_filter', attributes: { page_wide: true } },
			CrossFilter
		);
		const [warning] = filtersExist('filters')(
			{ tag: 'download', attributes: { filters: ['cross_filter'] } } as unknown as Node,
			config,
			{ ...context, filters: pageWide }
		);
		expect(warning.message).toContain('redundant');
		const [optedOut] = filtersExist('filters')(
			{
				tag: 'download',
				attributes: { filters: ['cross_filter'], cross_filter: false }
			} as unknown as Node,
			config,
			{ ...context, filters: pageWide }
		);
		expect(optedOut.message).toContain('add cross_filter=true');
	});

	it('says a component without the attribute does not take part, whether or not the page registered the group', () => {
		for (const id of ['cross_filter', 'cross_filter:returns']) {
			const [warning] = validate('repeat', [id]);
			expect(warning.level).toBe('warning');
			expect(warning.message).toContain("repeat doesn't take part in cross-filtering");
		}
	});

	it('still errors on an unknown filter id', () => {
		expect(validate('download', ['missing'])[0].level).toBe('error');
	});
});
