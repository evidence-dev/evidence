/**
 * Run a single statement inside `BEGIN READ ONLY` … `COMMIT` via the extended query protocol.
 *
 * Stacked statements could COMMIT out of, or switch, the read-only transaction; the extended
 * protocol (`queryMode: 'extended'`) accepts at most one statement. Parameterized on the pool/client
 * shape so `@evidence/core` needs no `pg` dependency.
 */
export interface PgReadOnlyClient<R> {
	query(config: string | { text: string; rowMode: 'array'; queryMode: 'extended' }): Promise<R>;
	release(err?: boolean | Error): void;
}

export interface PgReadOnlyPool<R> {
	connect(): Promise<PgReadOnlyClient<R>>;
}

export async function runPostgresReadOnly<R>(pool: PgReadOnlyPool<R>, sqlText: string): Promise<R> {
	const client = await pool.connect();
	let broken = false;
	try {
		await client.query('BEGIN READ ONLY');
		const result = await client.query({
			text: sqlText,
			rowMode: 'array',
			queryMode: 'extended'
		});
		await client.query('COMMIT');
		return result;
	} catch (err) {
		await client.query('ROLLBACK').catch(() => {
			broken = true;
		});
		throw err;
	} finally {
		client.release(broken);
	}
}
