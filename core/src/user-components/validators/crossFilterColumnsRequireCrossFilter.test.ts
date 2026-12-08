// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Node } from '@markdoc/markdoc';
import { CrossFilter } from '../../cross-filter/CrossFilter.svelte';
import { ClickHouseDialect } from '../../sql-dialect';
import { crossFilterColumnsRequireCrossFilter } from './crossFilterColumnsRequireCrossFilter';

const node = (attributes: Record<string, unknown>) =>
	({ attributes, location: undefined }) as unknown as Node;
const context = (pageWide: boolean | undefined) => ({
	metadata: undefined,
	inlineQueries: undefined,
	filters:
		pageWide === undefined
			? { get: () => undefined }
			: {
					get: () =>
						new CrossFilter(
							{
								id: 'cross_filter',
								userComponentName: 'cross_filter',
								attributes: { page_wide: pageWide }
							},
							{
								url: undefined,
								updateUrl: () => {},
								projectSettings: undefined,
								language: undefined,
								dialect: () => new ClickHouseDialect()
							}
						)
				}
});

describe('crossFilterColumnsRequireCrossFilter', () => {
	it('is quiet when the component participates', () => {
		expect(
			crossFilterColumnsRequireCrossFilter(
				node({ cross_filter_columns: ['state'], cross_filter: true }),
				{},
				context(undefined)
			)
		).toEqual([]);
		expect(
			crossFilterColumnsRequireCrossFilter(
				node({ cross_filter_columns: ['state'], cross_filter: 'sales' }),
				{},
				context(undefined)
			)
		).toEqual([]);
		expect(
			crossFilterColumnsRequireCrossFilter(
				node({ cross_filter_columns: ['state'] }),
				{},
				context(true)
			)
		).toEqual([]);
		expect(
			crossFilterColumnsRequireCrossFilter(node({ cross_filter: true }), {}, context(undefined))
		).toEqual([]);
	});

	it('warns when cross_filter_columns would silently do nothing', () => {
		const off = crossFilterColumnsRequireCrossFilter(
			node({ cross_filter_columns: ['state'] }),
			{},
			context(undefined)
		);
		expect(off).toHaveLength(1);
		expect(off[0].level).toBe('warning');
		expect(off[0].message).toContain('cross_filter=true');
		const optedOut = crossFilterColumnsRequireCrossFilter(
			node({ cross_filter_columns: ['state'], cross_filter: false }),
			{},
			context(true)
		);
		expect(optedOut[0].message).toContain('cross_filter=false');
	});
});
