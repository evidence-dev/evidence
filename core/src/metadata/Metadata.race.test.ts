import { describe, it, expect } from 'vitest';
import { Metadata } from './Metadata.svelte';
import type { QueryResult, AnyRowType } from '../user-components/interfaces/query-service';

// Defers every query so the test can interleave two load() calls and resolve
// them out of order, reproducing a slow earlier load finishing after a newer one.
class DeferredQueryService {
	readonly workspaceId = 'org1';
	readonly dialect = { caseInsensitiveIdentifiers: false } as never;
	#pending: Array<(r: QueryResult<never>) => void> = [];

	query<T extends AnyRowType>(): Promise<QueryResult<T>> {
		return new Promise<QueryResult<T>>((resolve) => {
			this.#pending.push(resolve as (r: QueryResult<never>) => void);
		});
	}

	// Resolve the Nth outstanding query() (managed load fires cols, views, models).
	resolve(index: number, result: QueryResult<never>) {
		this.#pending[index](result);
	}
}

const columns = (rows: unknown[]): QueryResult<never> =>
	({ rows, columns: [], error: null }) as unknown as QueryResult<never>;
const empty: QueryResult<never> = { rows: [], columns: [], error: null } as never;
const failed: QueryResult<never> = { rows: [], columns: [], error: 'boom' } as never;
const orderDetailsRows = [{ tableName: 'order_details', columnName: 'id', columnType: 'Int64' }];

describe('Metadata load() race', () => {
	it('a stale failing load does not flip loadFailed over a newer successful one', async () => {
		const qs = new DeferredQueryService();
		const m = new Metadata(qs as never);

		const loadA = m.load(); // queries 0,1,2 — will fail
		const loadB = m.load(); // queries 3,4,5 — will succeed

		// Newer load B completes first, populating the catalog.
		qs.resolve(3, columns(orderDetailsRows));
		qs.resolve(4, empty);
		qs.resolve(5, empty);
		await loadB;

		expect(m.loadFailed).toBe(false);
		expect(m.getTable('order_details')).toBeDefined();

		// Older load A now fails — it must not clobber the populated state.
		qs.resolve(0, failed);
		qs.resolve(1, empty);
		qs.resolve(2, empty);
		await expect(loadA).rejects.toThrow();

		expect(m.loadFailed).toBe(false);
		expect(m.getTable('order_details')).toBeDefined();
	});

	it('sets loadFailed when the latest load is the one that fails', async () => {
		const qs = new DeferredQueryService();
		const m = new Metadata(qs as never);

		const load = m.load();
		qs.resolve(0, failed);
		qs.resolve(1, empty);
		qs.resolve(2, empty);
		await expect(load).rejects.toThrow();

		expect(m.loadFailed).toBe(true);
	});
});

// Answers each query from its SQL; `hold` keeps matching queries pending until released.
class ScriptedQueryService {
	workspaceId = 'org1';
	readonly dialect = { caseInsensitiveIdentifiers: false } as never;
	readonly queries: string[] = [];
	#held: Array<() => void> = [];
	constructor(
		private answer: (sql: string) => QueryResult<never>,
		private hold: (sql: string) => boolean = () => false
	) {}

	query<T extends AnyRowType>(sql: string): Promise<QueryResult<T>> {
		this.queries.push(sql);
		const result = this.answer(sql) as QueryResult<T>;
		if (!this.hold(sql)) return Promise.resolve(result);
		return new Promise((resolve) => this.#held.push(() => resolve(result)));
	}

	release() {
		for (const go of this.#held.splice(0)) go();
	}
}

const datasetsIn = (sql: string) =>
	[...sql.matchAll(/`([a-z_]+)`\.INFORMATION_SCHEMA\.COLUMNS/g)].map((m) => m[1]);
const refusedOn = (dataset: string): QueryResult<never> =>
	({
		rows: [],
		columns: [],
		error: `Access Denied: Table p:${dataset}.INFORMATION_SCHEMA.COLUMNS: User does not have permission`
	}) as never;
const tableRows = (dataset: string) =>
	columns([{ table_schema: dataset, table_name: 'orders', column_name: 'id', data_type: 'INT64' }]);

describe('BigQuery catalog with datasets the identity may not read', () => {
	it('a superseded fallback load does not write its datasets into a newer catalog', async () => {
		let allowlist = ['old', 'denied'];
		let holdOld = true;
		const qs = new ScriptedQueryService(
			(sql) => {
				if (!sql.includes('INFORMATION_SCHEMA.COLUMNS')) return empty;
				const ds = datasetsIn(sql);
				if (ds.includes('denied')) return refusedOn('denied');
				return tableRows(ds[0]);
			},
			(sql) => holdOld && datasetsIn(sql).length === 1 && datasetsIn(sql)[0] === 'old'
		);
		const m = new Metadata(qs as never, {
			warehouseMode: 'bigquery',
			schemaAllowlist: () => allowlist
		});

		const stale = m.load(); // combined query refused, then waits on the per-dataset fallback
		await new Promise((r) => setTimeout(r, 0));
		allowlist = ['new'];
		await m.load();
		expect(m.getTable('new.orders')).toBeDefined();

		holdOld = false;
		qs.release();
		await stale;

		expect(m.getTable('new.orders')).toBeDefined();
		expect(m.getTable('old.orders')).toBeUndefined();
		expect(m.loadFailed).toBe(false);
	});

	it('skips refused datasets, keeps readable ones, and reloads with two queries', async () => {
		const qs = new ScriptedQueryService((sql) => {
			if (!sql.includes('INFORMATION_SCHEMA.COLUMNS')) return empty;
			const ds = datasetsIn(sql);
			return ds.includes('denied') ? refusedOn('denied') : tableRows(ds[0]);
		});
		const m = new Metadata(qs as never, {
			warehouseMode: 'bigquery',
			schemaAllowlist: ['denied', 'shared']
		});

		await m.load();
		expect(m.getTable('shared.orders')).toBeDefined();
		expect(m.getTable('denied.orders')).toBeUndefined();
		expect(m.loadFailed).toBe(false);

		const before = qs.queries.length;
		await m.load();
		expect(qs.queries.length - before).toBe(2);
		expect(m.getTable('shared.orders')).toBeDefined();
	});

	it('a refusal in one workspace does not hide the dataset after switching workspace', async () => {
		let workspace = 'org1';
		const qs = new ScriptedQueryService((sql): QueryResult<never> => {
			if (!sql.includes('INFORMATION_SCHEMA.COLUMNS')) return empty;
			const ds = datasetsIn(sql);
			return workspace === 'org1' && ds.includes('analytics')
				? refusedOn('analytics')
				: tableRows(ds[0]);
		});
		const m = new Metadata(qs as never, {
			warehouseMode: 'bigquery',
			schemaAllowlist: ['analytics', 'shared']
		});

		await m.load();
		expect(m.getTable('analytics.orders')).toBeUndefined();

		workspace = 'org2';
		qs.workspaceId = 'org2';
		await m.load();
		expect(m.getTable('analytics.orders')).toBeDefined();
	});

	it('a project-wide refusal fails the load without querying datasets one by one', async () => {
		const qs = new ScriptedQueryService((sql) =>
			sql.includes('INFORMATION_SCHEMA.COLUMNS')
				? ({
						rows: [],
						columns: [],
						error: 'Access Denied: Project p: User does not have bigquery.jobs.create permission'
					} as never)
				: empty
		);
		const m = new Metadata(qs as never, { warehouseMode: 'bigquery', schemaAllowlist: ['a', 'b'] });

		await expect(m.load()).rejects.toThrow();
		const columnQueries = qs.queries.filter((q) => q.includes('INFORMATION_SCHEMA.COLUMNS'));
		expect(columnQueries.every((q) => datasetsIn(q).length === 2)).toBe(true);
		expect(m.loadFailed).toBe(true);
	}, 15_000);
});
