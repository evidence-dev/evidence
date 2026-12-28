import { describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { ClickHouseDialect } from '../../../sql-dialect';
import { TableModel } from './TableModel.svelte';

type Attributes = ConstructorParameters<typeof TableModel>[0]['attributes'];

function tableModel(attributes: Record<string, unknown>): TableModel {
	return new TableModel({
		attributes: {
			data: 'orders',
			dimensions: [],
			measures: [],
			pivots: [],
			filters: [],
			page_size: 10,
			...attributes
		} as unknown as Attributes,
		validationErrors: [],
		parent: null,
		deps: {
			connection: {
				id: 'default',
				type: 'managed',
				dialect: new ClickHouseDialect(),
				query: vi.fn()
			},
			filterContexts: undefined,
			inlineQueries: undefined,
			projectSettings: undefined,
			defaultRefreshInterval: undefined,
			isQueryEngineV3: () => false
		}
	});
}

describe('TableModel with infinite_scroll', () => {
	it('asks for whole chunks from the top, however the table was paged', () => {
		const model = tableModel({ infinite_scroll: true });
		model.page = 3;
		// Opening the fullscreen view sets this
		model.pageSizeOverride = 28;
		flushSync();
		expect(model.sqlState).toMatchObject({ page: 0, pageSizeOverride: 500, stablePages: true });
		expect(model.queryConfig).toMatchObject({ page_size: 500, stablePages: true });
	});

	it('goes back to pages on paper, which cannot scroll', () => {
		const model = tableModel({ infinite_scroll: true });
		model.page = 3;
		model.printing = true;
		flushSync();
		expect(model.infiniteScroll).toBe(false);
		expect(model.sqlState).toMatchObject({ page: 3, stablePages: false });
	});

	it('leaves other tables alone', () => {
		const model = tableModel({});
		model.page = 3;
		model.pageSizeOverride = 28;
		flushSync();
		expect(model.sqlState).toMatchObject({ page: 3, pageSizeOverride: 28, stablePages: false });
	});
});
