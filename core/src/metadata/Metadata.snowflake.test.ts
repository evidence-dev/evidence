import { describe, it, expect } from 'vitest';
import { Metadata } from './Metadata.svelte';
import type { QueryResult, AnyRowType } from '../user-components/interfaces/query-service';

class RecordingQueryService {
	readonly workspaceId = 'org1';
	readonly dialect = { caseInsensitiveIdentifiers: false } as never;
	readonly sql: string[] = [];

	async query<T extends AnyRowType>(sql: string): Promise<QueryResult<T>> {
		this.sql.push(sql);
		return { rows: [], columns: [], error: null } as never;
	}
}

describe('Metadata Snowflake catalog', () => {
	it('keeps a schema with a backslash and quote inside its string literal', async () => {
		const qs = new RecordingQueryService();
		const m = new Metadata(qs as never, {
			warehouseMode: 'snowflake',
			schemaAllowlist: [String.raw`x\') OR 1=1 --`]
		});
		await m.load();

		expect(qs.sql).toHaveLength(2);
		for (const sql of qs.sql) {
			expect(sql).toContain(String.raw`WHERE TABLE_SCHEMA IN ('x\\\') OR 1=1 --')`);
		}
	});
});
