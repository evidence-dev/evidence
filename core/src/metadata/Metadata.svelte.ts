import { toast } from 'svelte-sonner';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
	getClickHouseToJsType,
	cleanClickHouseType
} from '../user-components/common/typeConversions';
import { getSnowflakeToJsType } from '../connectors/snowflake/type-mapping';
import { getBigQueryToJsType } from '../connectors/bigquery/type-mapping';
import { getMssqlToJsType } from '../connectors/mssql/type-mapping';
import { getDatabricksToJsType } from '../connectors/databricks/type-mapping';
import { getAthenaToJsType } from '../connectors/athena/type-mapping';
import { getPostgresToJsType } from '../connectors/postgres/type-mapping';
import { getRedshiftToJsType } from '../connectors/redshift/type-mapping';
import { escapeBackslashStringLiteral, escapeRedshiftStringLiteral } from '../sql-dialect/common';
import { getMotherduckToJsType } from '../connectors/motherduck/type-mapping';
import { COUPLER_IO_COLUMNS_SQL } from './coupler-io-catalog';
import { TableMetadata } from './TableMetadata.svelte';
import { groupColumnsByTable } from './group-columns';
import {
	managedColumnsSql,
	managedViewsSql,
	managedModelsSql,
	NO_QUERY_CACHE
} from './managed-catalog';
import {
	REDSHIFT_CURRENT_SCHEMA_SQL,
	REDSHIFT_EXTERNAL_TABLE_TYPE,
	isRedshiftInternalTable,
	qualifyRedshiftTableName
} from './redshift-catalog';
import type { IMetadata, ITableMetadata } from './metadata';
import { arrowToJsType } from './metadata';
import type {
	QueryService,
	AnyRowType,
	QueryResult
} from '../user-components/interfaces/query-service';
import { extract, watch, type MaybeGetter } from 'runed';
import pRetry, { AbortError } from 'p-retry';
import { logger } from '../shims/logger';
import type { WarehouseMode } from '../connectors/warehouse-mode';

// Default client-side wait for a catalog scan. Kept short for server/AI contexts
// (validation, list_tables) that await the catalog and should degrade rather than
// block. The interactive editor overrides this via `catalogTimeoutMs` — the abort is
// never forwarded to the warehouse, so a short client budget doesn't cancel or speed
// up the scan (it runs to completion server-side and caches regardless); it only
// decides whether the client sees success or a self-inflicted timeout error.
const DEFAULT_CATALOG_QUERY_TIMEOUT_MS = 15_000;
const CATALOG_QUERY_RETRIES = 2;
const BIGQUERY_DATASET_CONCURRENCY = 4;

// A refusal on one dataset (BigQuery reports missing datasets this way to identities without
// project-wide access). A project-level refusal or any other error still fails the whole load.
function isDatasetRefusal(error: string): boolean {
	return error.includes('Access Denied: Table ') || error.includes('Access Denied: Dataset ');
}

// After a cold-miss timeout the server keeps scanning and warms its cache; these
// silent retries pick that up so the schema panel self-heals instead of surfacing an
// error on a routine load. Bounded — a very slow (90s+) scan still needs a manual
// retry until the catalog is served from a durable store.
const CATALOG_REVALIDATE_DELAYS_MS = [15_000, 45_000];

export type MetadataOpts = {
	// Getters so a persistent layout that swaps orgs (without a full reload)
	// re-introspects against the new org's warehouse instead of the old mode.
	warehouseMode?: MaybeGetter<WarehouseMode>;
	schemaAllowlist?: MaybeGetter<string[]>;
	/**
	 * True when the warehouse is fully configured (secret saved). When false
	 * and warehouseMode is snowflake/bigquery, the loader skips introspection
	 * silently — the org has selected a native warehouse but not yet connected
	 * it, so 400ing on every layout mount is just noise.
	 */
	warehouseConfigured?: MaybeGetter<boolean>;
	/**
	 * Client-side timeout for a catalog scan (ms). Defaults to a short fast-fail
	 * (server/AI contexts degrade rather than block). The interactive editor sets
	 * this high so a slow-but-successful scan (Snowflake p90 ~40s) completes inline
	 * instead of surfacing a timeout error — the load is non-blocking, so a longer
	 * wait just keeps the schema-panel skeleton up.
	 */
	catalogTimeoutMs?: MaybeGetter<number>;
	/**
	 * An engine-backed catalog (QEv3): rows come pre-grouped per table (name +
	 * columns) from the engine's catalogue instead of warehouse-specific
	 * introspection SQL. Takes precedence over warehouseMode branches when set.
	 */
	catalogProvider?: MaybeGetter<CatalogProvider | undefined>;
};

/** A catalog served whole from one call — the engine's `GET /api/tables` shape. */
export type CatalogProvider = () => Promise<ProviderCatalogTable[]>;

/**
 * Catalogue column types are the source's own SQL names (`NUMBER`, `VARCHAR`), so they map with that
 * source's rules; anything else (models, unknown sources) carries Arrow names.
 */
function catalogJsType(connectionType: string | undefined, columnType: string) {
	const sourceType = (() => {
		switch (connectionType) {
			case 'snowflake':
				return getSnowflakeToJsType(columnType);
			case 'postgres':
				return getPostgresToJsType(columnType);
			case 'redshift':
				return getRedshiftToJsType(columnType);
			case 'databricks':
				return getDatabricksToJsType(columnType);
			case 'bigquery':
				return getBigQueryToJsType(columnType);
			case 'mssql':
			case 'sqlserver':
				return getMssqlToJsType(columnType);
			case 'athena':
				return getAthenaToJsType(columnType);
			case 'motherduck':
				return getMotherduckToJsType(columnType);
			case 'clickhouse':
				return getClickHouseToJsType(columnType);
			default:
				return 'unknown';
		}
	})();
	return sourceType === 'unknown' ? arrowToJsType(columnType) : sourceType;
}
export type ProviderCatalogTable = {
	name: string;
	columns: { name: string; type?: string }[];
	tableType?: ITableMetadata['tableType'];
	source?: ITableMetadata['source'];
};

export class Metadata {
	get tables() {
		return [...this.#tables.values()];
	}

	get loading() {
		return this.#loading;
	}

	// Last load() threw (e.g. catalog timeout); distinct from loaded-but-empty so validators don't assert "table missing".
	get loadFailed() {
		return this.#loadFailed;
	}

	#tables = new SvelteMap<string, TableMetadata>();

	#loading = $state(true);

	#loadFailed = $state(false);

	// Bumped each load(); a superseded in-flight load checks this before writing terminal state.
	#loadGeneration = 0;
	#bigQueryRefused: { key: string; errors: Map<string, string> } = { key: '', errors: new Map() };

	#revalidateTimer: ReturnType<typeof setTimeout> | undefined;

	#revalidateAttempts = 0;

	#queryService: QueryService;

	#warehouseModeSource: MaybeGetter<WarehouseMode>;

	#schemaAllowlistSource: MaybeGetter<string[]>;

	#warehouseConfiguredSource: MaybeGetter<boolean>;

	#catalogTimeoutSource: MaybeGetter<number>;
	#catalogProviderSource: MaybeGetter<CatalogProvider | undefined>;

	// Read at load() time so an org swap under a persistent layout picks up the
	// new org's values rather than the ones captured at construction.
	get #warehouseMode(): WarehouseMode {
		return extract(this.#warehouseModeSource) ?? 'managed';
	}

	get #schemaAllowlist(): string[] {
		return extract(this.#schemaAllowlistSource) ?? [];
	}

	get #warehouseConfigured(): boolean {
		return extract(this.#warehouseConfiguredSource) ?? true;
	}

	get #catalogTimeoutMs(): number {
		return extract(this.#catalogTimeoutSource) ?? DEFAULT_CATALOG_QUERY_TIMEOUT_MS;
	}

	constructor(queryService: QueryService, opts?: MetadataOpts) {
		this.#queryService = queryService;
		this.#warehouseModeSource = opts?.warehouseMode ?? 'managed';
		this.#schemaAllowlistSource = opts?.schemaAllowlist ?? [];
		this.#warehouseConfiguredSource = opts?.warehouseConfigured ?? true;
		this.#catalogTimeoutSource = opts?.catalogTimeoutMs ?? DEFAULT_CATALOG_QUERY_TIMEOUT_MS;
		this.#catalogProviderSource = opts?.catalogProvider;

		watch(
			() => extract(this.#queryService.workspaceId),
			() => {
				// Failures surface via loadFailed + a toast; swallow the rejection so a
				// cold-miss timeout doesn't become an unhandled promise rejection.
				void this.load().catch(() => {});
			}
		);
	}

	/**
	 * Case-sensitivity default for TableMetadata instances we build. Centralised
	 * here so every construction site picks it up from the active dialect.
	 */
	get #tableOpts() {
		return { caseInsensitive: this.#queryService.dialect.caseInsensitiveIdentifiers };
	}

	getTable(name: string): TableMetadata | undefined {
		const exact = this.#tables.get(name);
		if (exact) return exact;

		// Snowflake-style case-folding: `public.orders` should find `PUBLIC.ORDERS`
		// in metadata. Only scan on dialects that case-fold unquoted identifiers
		// so ClickHouse behaviour is unchanged.
		if (!this.#queryService.dialect.caseInsensitiveIdentifiers) return undefined;

		const upper = name.toUpperCase();
		for (const [key, table] of this.#tables) {
			if (key.toUpperCase() === upper) return table;
		}
		return undefined;
	}

	protected addTableMetadata(table: TableMetadata): void {
		this.#tables.set(table.name, table);
	}

	protected removeTableMetadata(name: string): void {
		this.#tables.delete(name);
	}

	protected getQueryService(): QueryService {
		return this.#queryService;
	}

	get dialect() {
		return this.#queryService.dialect;
	}

	get isQueryEngineV3(): boolean {
		return this.#queryService.isQueryEngineV3 === true;
	}

	async load(): Promise<void> {
		const generation = ++this.#loadGeneration;
		// A fresh load supersedes any pending silent revalidation.
		clearTimeout(this.#revalidateTimer);
		this.#revalidateTimer = undefined;
		this.#loading = true;
		this.#loadFailed = false;
		// Snapshot so a failing reload can fall back to the last-known catalog instead
		// of blanking the schema panel while the server keeps warming its cache.
		const lastKnown = new Map(this.#tables);
		const isProviderLoad = Boolean(extract(this.#catalogProviderSource));
		this.#tables.clear();
		try {
			await this.#dispatchLoad(generation);
			this.#revalidateAttempts = 0;
		} catch (e) {
			// A slower earlier load that fails after a newer load already succeeded
			// must not flip loadFailed back on over a populated catalog.
			if (generation === this.#loadGeneration) {
				this.#loadFailed = true;
				if (!isProviderLoad && this.#tables.size === 0 && lastKnown.size > 0) {
					for (const [name, table] of lastKnown) this.#tables.set(name, table);
				}
				// Cold start with nothing to show: deliberately surface NO toast. Keep the
				// loading state up and silently retry to catch the server-warmed cache;
				// consumers see the failure passively via loadFailed once retries run out.
				if (
					this.#tables.size === 0 &&
					this.#revalidateAttempts < CATALOG_REVALIDATE_DELAYS_MS.length
				) {
					const delay = CATALOG_REVALIDATE_DELAYS_MS[this.#revalidateAttempts++];
					this.#loading = true;
					const timer = setTimeout(() => {
						void this.load().catch(() => {});
					}, delay);
					// Don't let a background revalidation keep a Node process (tests) alive.
					(timer as unknown as { unref?: () => void }).unref?.();
					this.#revalidateTimer = timer;
				}
			}
			throw e;
		}
	}

	async #dispatchLoad(generation: number): Promise<void> {
		const provider = extract(this.#catalogProviderSource);
		if (provider) {
			return await this.#loadFromProvider(provider, generation);
		}

		// Org picked a native warehouse but hasn't saved credentials yet — every
		// query would 400. Skip silently so the connectors page can render
		// without a "Failed to load schema" toast.
		if (
			!this.#warehouseConfigured &&
			(this.#warehouseMode === 'snowflake' ||
				this.#warehouseMode === 'bigquery' ||
				this.#warehouseMode === 'fabric' ||
				this.#warehouseMode === 'clickhouse' ||
				this.#warehouseMode === 'databricks' ||
				this.#warehouseMode === 'postgres' ||
				this.#warehouseMode === 'cube' ||
				this.#warehouseMode === 'redshift' ||
				this.#warehouseMode === 'motherduck' ||
				this.#warehouseMode === 'sqlserver' ||
				this.#warehouseMode === 'athena' ||
				this.#warehouseMode === 'coupler-io')
		) {
			this.#loading = false;
			return;
		}

		if (this.#warehouseMode === 'snowflake') {
			return await this.#loadSnowflake();
		}

		if (this.#warehouseMode === 'bigquery') {
			return await this.#loadBigQuery(generation);
		}

		if (this.#warehouseMode === 'fabric') {
			return await this.#loadTsql('Microsoft Fabric');
		}

		if (this.#warehouseMode === 'sqlserver') {
			return await this.#loadTsql('SQL Server');
		}

		if (this.#warehouseMode === 'clickhouse') {
			return await this.#loadClickHouse();
		}

		if (this.#warehouseMode === 'databricks') {
			return await this.#loadDatabricks();
		}

		if (this.#warehouseMode === 'postgres') {
			return await this.#loadPostgres();
		}

		if (this.#warehouseMode === 'cube') {
			return await this.#loadCube();
		}

		if (this.#warehouseMode === 'redshift') {
			return await this.#loadRedshift();
		}

		if (this.#warehouseMode === 'motherduck') {
			return this.#loadMotherduck();
		}

		if (this.#warehouseMode === 'athena') {
			return await this.#loadAthena();
		}

		if (this.#warehouseMode === 'coupler-io') {
			return this.#loadCouplerIo();
		}

		try {
			// filter out clickhouse table by removing the table starting with .
			const [tableColumnsResult, viewTablesResult, modelTablesResults] = await Promise.all([
				pRetry(
					() =>
						this.#queryService.query<{
							tableName: string;
							columnName: string;
							columnType: string;
						}>(`${managedColumnsSql()} ${NO_QUERY_CACHE}`, { noCache: true }),
					{ retries: 4 }
				),
				// Get list of views to distinguish them from regular tables
				pRetry(
					() =>
						this.#queryService.query<{ name: string }>(`${managedViewsSql()} ${NO_QUERY_CACHE}`, {
							noCache: true
						}),
					{ retries: 4 }
				),
				pRetry(
					() =>
						this.#queryService.query<{ name: string }>(`${managedModelsSql()} ${NO_QUERY_CACHE}`, {
							noCache: true
						}),
					{ retries: 4 }
				)
			]);

			if (tableColumnsResult.error) {
				logger.error({ tableColumnsResult }, 'Failed to fetch organization metadata');
				throw new Error(`Failed to fetch organization metadata: ${tableColumnsResult.error}`);
			}

			// Create a set of view names and model names
			const viewNamesArray = viewTablesResult.error
				? []
				: viewTablesResult.rows.map((row) => row.name);
			const viewNamesSet = new SvelteSet(viewNamesArray);

			const modelsNamesArray = modelTablesResults.error
				? []
				: modelTablesResults.rows.map((row) => row.name);
			const modelsNamesSet = new SvelteSet(modelsNamesArray);

			const columnsByTable = groupColumnsByTable(
				tableColumnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: cleanClickHouseType(columnType),
					jsType: getClickHouseToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							// A view is only a model when it's also in the models table; anything
							// that isn't a view is a plain table.
							tableType:
								viewNamesSet.has(tableName) && modelsNamesSet.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch organization metadata');
			throw new Error(`Failed to fetch organization metadata`, { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	// Never retries a timeout (that would stack more long scans onto the pool); resolves error-shaped so callers keep the `.error` contract.
	async #catalogQuery<RowType extends AnyRowType>(sql: string): Promise<QueryResult<RowType>> {
		const timeoutMs = this.#catalogTimeoutMs;
		try {
			return await pRetry(
				async () => {
					const controller = new AbortController();
					const timer = setTimeout(() => controller.abort(), timeoutMs);
					try {
						const result = await this.#queryService.query<RowType>(sql, {
							noCache: true,
							catalogCache: true,
							signal: controller.signal
						});
						// Snapshot before inspecting the result so a timer firing mid-check
						// can't reclassify a genuine error as a non-retryable timeout.
						const timedOut = controller.signal.aborted;
						if (result.error) {
							if (timedOut) {
								throw new AbortError(`Catalog query timed out after ${timeoutMs}ms`);
							}
							// A dataset refusal won't change on retry.
							if (isDatasetRefusal(result.error)) {
								throw new AbortError(result.error);
							}
							throw new Error(result.error);
						}
						return result;
					} finally {
						clearTimeout(timer);
					}
				},
				{ retries: CATALOG_QUERY_RETRIES }
			);
		} catch (e) {
			return { rows: [], columns: [], error: e instanceof Error ? e.message : String(e) };
		}
	}

	async #loadFromProvider(provider: CatalogProvider, generation: number): Promise<void> {
		const tables = await provider();
		if (generation !== this.#loadGeneration) return;
		for (const table of tables) {
			const columns: ITableMetadata['columns'] = {};
			for (const column of table.columns) {
				columns[column.name] = {
					name: column.name,
					type: column.type ?? '',
					jsType: catalogJsType(table.source?.connectionType, column.type ?? '')
				};
			}
			this.#tables.set(
				table.name,
				new TableMetadata(
					{
						name: table.name,
						columns,
						tableType: table.tableType ?? 'table',
						...(table.source ? { source: table.source } : {})
					},
					{
						caseInsensitive: true
					}
				)
			);
		}
		this.#loading = false;
	}

	async #loadSnowflake(): Promise<void> {
		try {
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `WHERE TABLE_SCHEMA IN (${this.#schemaAllowlist.map((s) => `'${escapeBackslashStringLiteral(s)}'`).join(', ')})`
					: `WHERE TABLE_SCHEMA <> 'INFORMATION_SCHEMA'`;

			const [columnsResult, viewsResult] = await Promise.all([
				this.#catalogQuery<{
					tableName: string;
					columnName: string;
					columnType: string;
				}>(
					`SELECT TABLE_SCHEMA || '.' || TABLE_NAME as "tableName",
       COLUMN_NAME as "columnName",
       DATA_TYPE as "columnType"
FROM INFORMATION_SCHEMA.COLUMNS
${schemaFilter}
ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`
				),
				this.#catalogQuery<{ name: string }>(
					`SELECT TABLE_SCHEMA || '.' || TABLE_NAME as "name"
FROM INFORMATION_SCHEMA.VIEWS
${schemaFilter}`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Snowflake metadata');
				throw new Error(`Failed to fetch Snowflake metadata: ${columnsResult.error}`);
			}

			const viewNames = new SvelteSet(viewsResult.error ? [] : viewsResult.rows.map((r) => r.name));

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getSnowflakeToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Snowflake metadata');
			throw new Error('Failed to fetch Snowflake metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadTsql(label: string): Promise<void> {
		try {
			// T-SQL (Fabric, SQL Server): INFORMATION_SCHEMA.COLUMNS / .VIEWS (no `system.columns`),
			// string concat via CONCAT (not `||`), and double-quoted column aliases
			// (valid with QUOTED_IDENTIFIER ON, the default).
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `WHERE TABLE_SCHEMA IN (${this.#schemaAllowlist.map((s) => `'${s.replace(/'/g, "''")}'`).join(', ')})`
					: `WHERE TABLE_SCHEMA NOT IN ('INFORMATION_SCHEMA', 'sys')`;

			const [columnsResult, viewsResult] = await Promise.all([
				this.#catalogQuery<{
					tableName: string;
					columnName: string;
					columnType: string;
				}>(
					`SELECT CONCAT(TABLE_SCHEMA, '.', TABLE_NAME) as "tableName",
       COLUMN_NAME as "columnName",
       DATA_TYPE as "columnType"
FROM INFORMATION_SCHEMA.COLUMNS
${schemaFilter}
ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`
				),
				this.#catalogQuery<{ name: string }>(
					`SELECT CONCAT(TABLE_SCHEMA, '.', TABLE_NAME) as "name"
FROM INFORMATION_SCHEMA.VIEWS
${schemaFilter}`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, `Failed to fetch ${label} metadata`);
				throw new Error(`Failed to fetch ${label} metadata: ${columnsResult.error}`);
			}

			const viewNames = new SvelteSet(viewsResult.error ? [] : viewsResult.rows.map((r) => r.name));

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getMssqlToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, `Failed to fetch ${label} metadata`);
			throw new Error(`Failed to fetch ${label} metadata`, { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadDatabricks(): Promise<void> {
		try {
			// Databricks Unity Catalog exposes INFORMATION_SCHEMA.COLUMNS / .VIEWS
			// scoped to the session catalog. Spark uses backticks for identifier
			// quoting (double quotes are string literals in ANSI mode), so column
			// aliases are backticked.
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `WHERE table_schema IN (${this.#schemaAllowlist.map((s) => `'${s.replace(/'/g, "''")}'`).join(', ')})`
					: `WHERE table_schema <> 'information_schema'`;

			const [columnsResult, viewsResult] = await Promise.all([
				this.#catalogQuery<{
					tableName: string;
					columnName: string;
					columnType: string;
				}>(
					`SELECT CONCAT(table_schema, '.', table_name) AS \`tableName\`,
       column_name AS \`columnName\`,
       data_type AS \`columnType\`
FROM information_schema.columns
${schemaFilter}
ORDER BY table_schema, table_name, ordinal_position`
				),
				this.#catalogQuery<{ name: string }>(
					`SELECT CONCAT(table_schema, '.', table_name) AS \`name\`
FROM information_schema.views
${schemaFilter}`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Databricks metadata');
				throw new Error(`Failed to fetch Databricks metadata: ${columnsResult.error}`);
			}

			const viewNames = new SvelteSet(viewsResult.error ? [] : viewsResult.rows.map((r) => r.name));

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getDatabricksToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Databricks metadata');
			throw new Error('Failed to fetch Databricks metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadAthena(): Promise<void> {
		try {
			// Athena (Trino) scopes information_schema to the session catalog. Trino
			// lowercases output column names even when quoted, so aliases are snake_case.
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `WHERE table_schema IN (${this.#schemaAllowlist.map((s) => `'${s.replace(/'/g, "''")}'`).join(', ')})`
					: `WHERE table_schema <> 'information_schema'`;

			const [columnsResult, viewsResult] = await Promise.all([
				this.#catalogQuery<{
					table_name: string;
					column_name: string;
					column_type: string;
				}>(
					`SELECT table_schema || '.' || table_name AS table_name,
       column_name AS column_name,
       data_type AS column_type
FROM information_schema.columns
${schemaFilter}
ORDER BY table_schema, table_name, ordinal_position`
				),
				this.#catalogQuery<{ name: string }>(
					`SELECT table_schema || '.' || table_name AS name
FROM information_schema.views
${schemaFilter}`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Athena metadata');
				throw new Error(`Failed to fetch Athena metadata: ${columnsResult.error}`);
			}

			const viewNames = new SvelteSet(viewsResult.error ? [] : viewsResult.rows.map((r) => r.name));

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.table_name,
				({ column_name, column_type }) => ({
					name: column_name,
					type: column_type,
					jsType: getAthenaToJsType(column_type)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Athena metadata');
			throw new Error('Failed to fetch Athena metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadMotherduck(): Promise<void> {
		try {
			// DuckDB exposes a standard `information_schema`. String concat is `||`,
			// and double-quoted column aliases are valid. Exclude the engine's own
			// system catalogs when no explicit allowlist is configured.
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `WHERE table_schema IN (${this.#schemaAllowlist.map((s) => `'${s.replace(/'/g, "''")}'`).join(', ')})`
					: `WHERE table_schema NOT IN ('information_schema', 'pg_catalog')`;

			const [columnsResult, viewsResult] = await Promise.all([
				this.#catalogQuery<{
					tableName: string;
					columnName: string;
					columnType: string;
				}>(
					`SELECT table_schema || '.' || table_name as "tableName",
       column_name as "columnName",
       data_type as "columnType"
FROM information_schema.columns
${schemaFilter}
ORDER BY table_schema, table_name, ordinal_position`
				),
				this.#catalogQuery<{ name: string }>(
					`SELECT table_schema || '.' || table_name as "name"
FROM information_schema.views
${schemaFilter}`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch MotherDuck metadata');
				throw new Error(`Failed to fetch MotherDuck metadata: ${columnsResult.error}`);
			}

			const viewNames = new SvelteSet(viewsResult.error ? [] : viewsResult.rows.map((r) => r.name));

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getMotherduckToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch MotherDuck metadata');
			throw new Error('Failed to fetch MotherDuck metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadCouplerIo(): Promise<void> {
		try {
			// The Coupler.io executor answers this sentinel from the dataset catalog
			// (one table per dataset, typed DuckDB columns) without calling /query.
			const columnsResult = await this.#catalogQuery<{
				tableName: string;
				columnName: string;
				columnType: string;
			}>(COUPLER_IO_COLUMNS_SQL);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Coupler.io metadata');
				throw new Error(`Failed to fetch Coupler.io metadata: ${columnsResult.error}`);
			}

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getMotherduckToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata({ name: tableName, columns, tableType: 'table' }, this.#tableOpts)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Coupler.io metadata');
			throw new Error('Failed to fetch Coupler.io metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadPostgres(): Promise<void> {
		try {
			// Introspect via pg_catalog (not information_schema) so materialized views
			// are included — information_schema omits them. relkind: r=table, v=view,
			// m=matview, p=partitioned table, f=foreign table. Views + matviews surface
			// as 'model'; the rest as 'table'.
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `AND n.nspname IN (${this.#schemaAllowlist.map((sc) => `'${sc.replace(/'/g, "''")}'`).join(', ')})`
					: `AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`;

			const columnsResult = await this.#catalogQuery<{
				tableName: string;
				columnName: string;
				columnType: string;
				relKind: string;
			}>(
				`SELECT CASE WHEN n.nspname = current_schema() THEN c.relname ELSE n.nspname || '.' || c.relname END AS "tableName",
       a.attname AS "columnName",
       format_type(a.atttypid, a.atttypmod) AS "columnType",
       c.relkind AS "relKind"
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f')
  AND a.attnum > 0
  AND NOT a.attisdropped
  ${schemaFilter}
ORDER BY n.nspname, c.relname, a.attnum`
			);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Postgres metadata');
				throw new Error(`Failed to fetch Postgres metadata: ${columnsResult.error}`);
			}

			// Views ('v') and materialized views ('m') are shown as models.
			const modelNames = new SvelteSet(
				columnsResult.rows
					.filter((r) => r.relKind === 'v' || r.relKind === 'm')
					.map((r) => r.tableName)
			);

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getPostgresToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: modelNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Postgres metadata');
			throw new Error('Failed to fetch Postgres metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadCube(): Promise<void> {
		try {
			// Cube's SQL API exposes cubes and views as tables through information_schema
			// (the surface BI tools introspect), NOT the full pg_catalog/relkind path
			// Postgres uses — Cube doesn't implement matviews or partitioned/foreign
			// relations. Cube publishes everything under the `public` schema, so unqualify
			// it and qualify anything else. Both cubes AND Cube "views" report
			// table_type='BASE TABLE' in Cube's information_schema (only the meta-tables are
			// 'VIEW'), so table_type can't distinguish them — everything is a 'table' here.
			// The real cube-vs-view signal is Cube's /meta REST endpoint, not the SQL API.
			const schemaFilter =
				this.#schemaAllowlist.length > 0
					? `AND c.table_schema IN (${this.#schemaAllowlist.map((sc) => `'${sc.replace(/'/g, "''")}'`).join(', ')})`
					: `AND c.table_schema NOT IN ('information_schema', 'pg_catalog')`;

			const columnsResult = await this.#catalogQuery<{
				tableName: string;
				columnName: string;
				columnType: string;
			}>(
				`SELECT CASE WHEN c.table_schema = 'public' THEN c.table_name ELSE c.table_schema || '.' || c.table_name END AS "tableName",
       c.column_name AS "columnName",
       c.data_type AS "columnType"
FROM information_schema.columns c
WHERE TRUE
  ${schemaFilter}
ORDER BY c.table_schema, c.table_name, c.ordinal_position`
			);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Cube metadata');
				throw new Error(`Failed to fetch Cube metadata: ${columnsResult.error}`);
			}

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: columnType,
					jsType: getPostgresToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Cube metadata');
			throw new Error('Failed to fetch Cube metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadRedshift(): Promise<void> {
		try {
			// SVV_* (not pg_catalog) so late-binding views and Spectrum tables appear;
			// lowercase aliases because Redshift folds quoted identifiers to lowercase.
			const quote = (sc: string) => `'${escapeRedshiftStringLiteral(sc)}'`;
			const schemaFilter = (col: string) =>
				this.#schemaAllowlist.length > 0
					? `AND ${col} IN (${this.#schemaAllowlist.map(quote).join(', ')})`
					: `AND ${col} !~ '^pg_' AND ${col} <> 'information_schema'`;

			const [schemaResult, columnsResult, tablesResult] = await Promise.all([
				this.#catalogQuery<{ current_schema: string }>(REDSHIFT_CURRENT_SCHEMA_SQL),
				this.#catalogQuery<{
					table_schema: string;
					table_name: string;
					column_name: string;
					column_type: string;
				}>(
					`SELECT c.table_schema AS table_schema,
       c.table_name AS table_name,
       c.column_name AS column_name,
       c.data_type AS column_type
FROM svv_columns c
WHERE TRUE
  ${schemaFilter('c.table_schema')}
ORDER BY c.table_schema, c.table_name, c.ordinal_position`
				),
				this.#catalogQuery<{ table_schema: string; table_name: string; table_type: string }>(
					`SELECT t.table_schema AS table_schema,
       t.table_name AS table_name,
       t.table_type AS table_type
FROM svv_tables t
WHERE TRUE
  ${schemaFilter('t.table_schema')}`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch Redshift metadata');
				throw new Error(`Failed to fetch Redshift metadata: ${columnsResult.error}`);
			}

			// Without the current schema every table is shown qualified — still usable.
			if (schemaResult.error) {
				logger.warn({ schemaResult }, 'Failed to resolve Redshift current_schema()');
			}
			const currentSchema = schemaResult.error ? undefined : schemaResult.rows[0]?.current_schema;
			// SVV_TABLES failing is non-fatal: the browser loses the view badge and
			// external tables fall back to the current-schema rule.
			const tableRows = tablesResult.error ? [] : tablesResult.rows;
			const externalTables = new Set(
				tableRows
					.filter((r) => (r.table_type ?? '').toUpperCase() === REDSHIFT_EXTERNAL_TABLE_TYPE)
					.map((r) => `${r.table_schema}.${r.table_name}`)
			);
			const qualify = (row: { table_schema: string; table_name: string }) =>
				qualifyRedshiftTableName(row.table_schema, row.table_name, currentSchema, {
					external: externalTables.has(`${row.table_schema}.${row.table_name}`)
				});

			// Views (regular and late-binding) surface as 'model'; everything else —
			// base, external (Spectrum) and shared (datashare) tables — as 'table'.
			const viewNames = new SvelteSet(
				tableRows.filter((r) => (r.table_type ?? '').toUpperCase() === 'VIEW').map(qualify)
			);

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows.filter((row) => !isRedshiftInternalTable(row.table_name)),
				qualify,
				({ column_name, column_type }) => ({
					name: column_name,
					type: column_type,
					jsType: getRedshiftToJsType(column_type)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch Redshift metadata');
			throw new Error('Failed to fetch Redshift metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadClickHouse(): Promise<void> {
		try {
			// A customer's OWN ClickHouse — introspect system.columns / system.tables
			// scoped to their database(s). Deliberately NOT the managed-catalog.ts
			// path: no Evidence `demo`/`evidence` scopes and no Evidence "model"
			// detection. Tables are qualified `database.table`, consistent with the
			// other native warehouses; an empty allowlist scopes to the connection's
			// database via currentDatabase(). ('model' is just the schema browser's
			// tableType for views here, not Evidence's dbt-model concept.)
			const dbFilter =
				this.#schemaAllowlist.length > 0
					? `database IN (${this.#schemaAllowlist.map((s) => `'${s.replace(/'/g, "''")}'`).join(', ')})`
					: `database = currentDatabase()`;

			const [columnsResult, viewsResult] = await Promise.all([
				this.#catalogQuery<{
					tableName: string;
					columnName: string;
					columnType: string;
				}>(
					`SELECT concat(database, '.', table) AS tableName,
       name AS columnName,
       type AS columnType
FROM system.columns
WHERE ${dbFilter} AND table NOT LIKE '.%'
ORDER BY database, table, position`
				),
				this.#catalogQuery<{ name: string }>(
					`SELECT concat(database, '.', name) AS name
FROM system.tables
WHERE ${dbFilter} AND engine LIKE '%View%'`
				)
			]);

			if (columnsResult.error) {
				logger.error({ columnsResult }, 'Failed to fetch ClickHouse metadata');
				throw new Error(`Failed to fetch ClickHouse metadata: ${columnsResult.error}`);
			}

			const viewNames = new SvelteSet(viewsResult.error ? [] : viewsResult.rows.map((r) => r.name));

			const columnsByTable = groupColumnsByTable(
				columnsResult.rows,
				(row) => row.tableName,
				({ columnName, columnType }) => ({
					name: columnName,
					type: cleanClickHouseType(columnType),
					jsType: getClickHouseToJsType(columnType)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch ClickHouse metadata');
			throw new Error('Failed to fetch ClickHouse metadata', { cause: e });
		} finally {
			this.#loading = false;
		}
	}

	async #loadBigQuery(generation: number): Promise<void> {
		const allowlist = [...this.#schemaAllowlist];
		const isCurrent = () => generation === this.#loadGeneration;
		try {
			// BigQuery's INFORMATION_SCHEMA is per-dataset (or `region-*` with
			// elevated perms). We require an explicit datasets allowlist and fan
			// out per-dataset — much cheaper, and matches what the user opted in
			// to in the connectors UI.
			if (allowlist.length === 0) {
				const title = 'No BigQuery datasets configured';
				if (!toast.getActiveToasts().find((t) => t.title === title)) {
					toast.error(title, {
						description:
							'Add at least one dataset to your warehouse settings to enable schema introspection.',
						duration: Infinity
					});
				}
				return;
			}

			const escapeIdent = (s: string) => '`' + s.replace(/`/g, '\\`') + '`';
			const label = (dataset: string) => `'${dataset.replace(/'/g, "''")}'`;
			const columnsSql = (datasets: string[]) =>
				`${datasets
					.map(
						(dataset) =>
							`SELECT ${label(dataset)} AS table_schema, table_name, column_name, data_type, ordinal_position
FROM ${escapeIdent(dataset)}.INFORMATION_SCHEMA.COLUMNS`
					)
					.join('\nUNION ALL\n')}\nORDER BY table_schema, table_name, ordinal_position`;
			const viewsSql = (datasets: string[]) =>
				datasets
					.map(
						(dataset) =>
							`SELECT ${label(dataset)} AS table_schema, table_name
FROM ${escapeIdent(dataset)}.INFORMATION_SCHEMA.TABLES
WHERE table_type = 'VIEW'`
					)
					.join('\nUNION ALL\n');
			type ColumnRow = {
				table_schema: string;
				table_name: string;
				column_name: string;
				data_type: string;
			};
			type ViewRow = { table_schema: string; table_name: string };

			// Datasets this identity was refused on stay skipped until the workspace or allowlist changes,
			// so reloads and revalidations go back to the two-query path.
			const allowlistKey = `${extract(this.#queryService.workspaceId)}\n${allowlist.join('\n')}`;
			if (this.#bigQueryRefused.key !== allowlistKey) {
				this.#bigQueryRefused = { key: allowlistKey, errors: new Map() };
			}
			const refused = this.#bigQueryRefused.errors;
			const candidates = allowlist.filter((dataset) => !refused.has(dataset));

			let columnRows: ColumnRow[] = [];
			let viewRows: ViewRow[] = [];
			let anyReadable = false;
			if (candidates.length > 0) {
				const [columns, views] = await Promise.all([
					this.#catalogQuery<ColumnRow>(columnsSql(candidates)),
					this.#catalogQuery<ViewRow>(viewsSql(candidates))
				]);
				if (!columns.error) {
					anyReadable = true;
					columnRows = columns.rows;
					viewRows = views.error ? [] : views.rows;
				} else if (!isDatasetRefusal(columns.error)) {
					throw new Error(`Failed to fetch BigQuery metadata: ${columns.error}`);
				} else {
					// A refused dataset fails the combined query, so find the readable ones one by one.
					const readable: string[] = [];
					const sorted = [...candidates].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
					for (let i = 0; i < sorted.length; i += BIGQUERY_DATASET_CONCURRENCY) {
						if (!isCurrent()) return;
						const batch = await Promise.all(
							sorted.slice(i, i + BIGQUERY_DATASET_CONCURRENCY).map(async (dataset) => ({
								dataset,
								result: await this.#catalogQuery<ColumnRow>(columnsSql([dataset]))
							}))
						);
						for (const { dataset, result } of batch) {
							if (!result.error) {
								readable.push(dataset);
								for (const row of result.rows) columnRows.push(row);
							} else if (isDatasetRefusal(result.error)) {
								refused.set(dataset, result.error);
							} else {
								throw new Error(`Failed to fetch BigQuery metadata: ${result.error}`);
							}
						}
					}
					if (!isCurrent()) return;
					if (readable.length > 0) {
						anyReadable = true;
						const views = await this.#catalogQuery<ViewRow>(viewsSql(readable));
						viewRows = views.error ? [] : views.rows;
					}
					logger.warn(
						{ datasets: [...refused.keys()], errors: [...refused.values()] },
						'Skipped BigQuery datasets the warehouse identity cannot read'
					);
				}
			}

			// A newer load (e.g. after the allowlist changed) owns the catalog now.
			if (!isCurrent()) return;
			if (!anyReadable) {
				const error = [...refused.values()][0];
				logger.error({ errors: [...refused.values()] }, 'Failed to fetch BigQuery metadata');
				throw new Error(`Failed to fetch BigQuery metadata: ${error}`);
			}

			const viewNames = new SvelteSet(viewRows.map((v) => `${v.table_schema}.${v.table_name}`));
			const columnsByTable = groupColumnsByTable(
				columnRows,
				(row) => `${row.table_schema}.${row.table_name}`,
				({ column_name, data_type }) => ({
					name: column_name,
					type: data_type,
					jsType: getBigQueryToJsType(data_type)
				})
			);

			for (const [tableName, columns] of columnsByTable) {
				this.#tables.set(
					tableName,
					new TableMetadata(
						{
							name: tableName,
							columns,
							tableType: viewNames.has(tableName) ? 'model' : 'table'
						},
						this.#tableOpts
					)
				);
			}
		} catch (e) {
			logger.error(e, 'Failed to fetch BigQuery metadata');
			throw new Error('Failed to fetch BigQuery metadata', { cause: e });
		} finally {
			if (isCurrent()) this.#loading = false;
		}
	}

	toJSON(): IMetadata {
		return {
			tables: Object.fromEntries(
				this.#tables.entries().map(([name, table]) => [name, table.toJSON()])
			)
		};
	}
}
