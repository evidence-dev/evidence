/**
 * Evidence CLI Entry Point
 * This file is compiled into the binary.
 */

import path from 'node:path';
import { parseArgs, showHelp, showVersion, showDefault, BANNER, VERSION } from './args.ts';
import { hasConnectionYaml } from './server.shared.ts';
import {
	login,
	logout,
	whoami,
	listOrgs,
	switchOrg,
	getAuthStatus,
	generateToken
} from './auth.ts';
import { runQuery, executeQuery, resolveLoggedInWarehouse } from './query.ts';
import { dialectFor } from '@evidence/core/sql-dialect';
import { warehouseTypeForMode } from './org-warehouse.ts';
import {
	loadConnectionConfig,
	listTablesSql,
	nativeListTablesSql,
	qualifyTableName
} from './connection/index.ts';
import { managedColumnsSql, NO_QUERY_CACHE } from '@evidence/core/metadata/managed-catalog';
import { printResult, fail, EXIT_USAGE } from './output.ts';
import { listConnectors } from './connectors.ts';
import { listModelsCommand } from './models.ts';
import { lineageCommand } from './lineage.ts';
import { evalsCommand } from './evals.ts';
import { validate } from './validate.ts';
import { migrate } from './migrate/migrate.ts';
import { docs } from './docs.ts';
import { upgrade } from './upgrade.ts';
import { startupVersionCheck } from './version-check.ts';
import {
	track,
	startServeHeartbeat,
	getTelemetryStatus,
	setTelemetryEnabled,
	TELEMETRY_DOCS_URL
} from './telemetry.ts';
import { runInit } from './init/init.ts';
import { launch } from './launch.ts';
import { link } from './link.ts';
import { unlink } from './unlink.ts';
import { signup } from './signup.ts';

// ============================================================================
// Main
// ============================================================================

const args = parseArgs();

// --project <path> changes the effective project directory for everything
// downstream (loadConnectionConfig calls, SvelteKit server-side cwd reads,
// child processes spawned for `evidence dev`).
if (args.project) {
	const resolved = path.resolve(args.project);
	try {
		process.chdir(resolved);
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		if (code === 'ENOENT') {
			console.error(`Error: --project path does not exist: ${resolved}`);
		} else if (code === 'ENOTDIR') {
			console.error(`Error: --project path is not a directory: ${resolved}`);
		} else {
			console.error(
				`Error: could not change to --project path ${resolved}: ${err instanceof Error ? err.message : err}`
			);
		}
		process.exit(1);
	}
	process.env.EVIDENCE_PROJECT_CWD = resolved;
}

// `telemetry` must not report itself; `serve` reports only once it is listening,
// so a crash-looping container that fails preflight doesn't emit one event per restart.
const startupTasks: Promise<unknown>[] =
	args.command === 'telemetry' || args.command === 'serve'
		? []
		: [track('cli_command', { command: args.command })];
const skipVersionCheck = ['version', 'upgrade', 'help', 'init', 'telemetry'];
if (!skipVersionCheck.includes(args.command)) {
	startupTasks.push(startupVersionCheck({ exitIfUnsupported: args.command !== 'serve' }));
}
await Promise.all(startupTasks);

try {
	switch (args.command) {
		case 'default':
			showDefault(await getAuthStatus());
			process.exit(0);
			break;

		case 'help':
			showHelp();
			process.exit(0);
			break;

		case 'version':
			// Bare version string by default; structured under --format json/ndjson.
			// (There is no separate "schema" version in the product yet, so only
			// `cli` is reported.)
			if (args.output.format === 'json' || args.output.format === 'ndjson') {
				printResult({ kind: 'structured', value: { cli: VERSION } }, args.output);
			} else {
				showVersion();
			}
			process.exit(0);
			break;

		case 'init': {
			const result = await runInit({
				targetDir: args.initTargetDir,
				cwd: process.cwd(),
				force: args.initForce,
				warehouse: args.initWarehouse
			});
			const relative = path.relative(process.cwd(), result.projectRoot) || '.';
			console.log(`Created Evidence project at ${relative}`);
			console.log('');
			console.log('Next steps:');
			if (result.createdDirectory) console.log(`  cd ${args.initTargetDir}`);
			if (result.warehouse) {
				console.log(`  Add your ${result.warehouse} credentials to connection.yaml`);
			}
			console.log('  evidence dev');
			process.exit(0);
			break;
		}

		case 'login':
			await login();
			process.exit(0);
			break;

		case 'signup':
			await signup();
			process.exit(0);
			break;

		case 'logout':
			await logout();
			process.exit(0);
			break;

		case 'whoami':
			await whoami(args.output);
			process.exit(0);
			break;

		case 'orgs':
			await listOrgs();
			process.exit(0);
			break;

		case 'token':
			await generateToken();
			process.exit(0);
			break;

		case 'switch':
			if (!args.orgIdentifier) {
				console.error('Usage: evidence switch <organization name or id>');
				console.error('Example: evidence switch "My Organization"');
				console.error('\nRun `evidence orgs` to see available organizations.');
				process.exit(1);
			}
			await switchOrg(args.orgIdentifier);
			process.exit(0);
			break;

		case 'query':
			await runQuery(args.query, args.output);
			// runQuery handles exit codes
			break;

		case 'tables': {
			// List available tables — warehouse-specific (BQ has no SHOW TABLES).
			try {
				const cfg = await loadConnectionConfig(process.cwd());
				let catalogSql: string;
				if (cfg) {
					catalogSql = listTablesSql(cfg);
				} else {
					const org = await resolveLoggedInWarehouse();
					catalogSql = nativeListTablesSql(org.mode, org.schemaAllowlist);
				}
				const result = await executeQuery(catalogSql);

				// The full column set (name/schema/rows/kind) is gated behind
				// --verbose/--all; the default is a plain `schema.table` name list.
				if (args.output.verbose || args.output.all) {
					const rows = result.rows.map((r) => ({
						name: r.name ?? null,
						schema: r.schema_name ?? r.table_schema ?? null,
						rows: r.rows ?? null,
						kind: r.kind ?? null
					}));
					printResult(
						{
							kind: 'rows',
							columns: [{ name: 'name' }, { name: 'schema' }, { name: 'rows' }, { name: 'kind' }],
							rows
						},
						args.output
					);
				} else {
					const names = result.rows
						.map((r) => {
							const schema = (r.schema_name ?? r.table_schema) as string | undefined;
							const name = String(r.name);
							return schema ? `${schema}.${name}` : name;
						})
						.sort((a, b) => a.localeCompare(b));
					printResult({ kind: 'name-list', names }, args.output);
				}
				process.exit(0);
			} catch (err) {
				fail(err, args.output);
			}
			break;
		}

		case 'describe': {
			if (!args.tableName) {
				console.error('Usage: evidence describe <table_name>');
				console.error('Example: evidence describe demo_daily_orders');
				process.exit(EXIT_USAGE);
			}
			try {
				const cfg = await loadConnectionConfig(process.cwd());
				const result = await executeQuery(
					`SELECT * FROM ${qualifyTableName(args.tableName, cfg)} LIMIT 1`
				);
				// null = source didn't report nullability (e.g. proxied engine types).
				const rows = result.columns.map((c) => ({
					name: c.name,
					type: c.type || 'unknown',
					nullable: c.nullable ?? null
				}));
				printResult(
					{
						kind: 'rows',
						columns: [{ name: 'name' }, { name: 'type' }, { name: 'nullable' }],
						rows
					},
					args.output
				);
				process.exit(0);
			} catch (err) {
				fail(err, args.output);
			}
			break;
		}

		case 'schema':
			try {
				const cfg = await loadConnectionConfig(process.cwd());

				// --table narrows to a single table's column list (like describe).
				if (args.schemaTable) {
					const result = await executeQuery(
						`SELECT * FROM ${qualifyTableName(args.schemaTable, cfg)} LIMIT 1`
					);
					const rows = result.columns.map((c) => ({ name: c.name, type: c.type || 'unknown' }));
					printResult(
						{ kind: 'rows', columns: [{ name: 'name' }, { name: 'type' }], rows },
						args.output
					);
					process.exit(0);
				}

				// Default: one row per table with its column count.
				let summary: { schema: string | null; table: string; columns: number }[];

				const org = cfg ? null : await resolveLoggedInWarehouse();
				if (org?.mode === 'managed') {
					// One catalog query instead of an N+1 `SELECT * LIMIT 1` per table.
					const catalog = await executeQuery(`${managedColumnsSql()} ${NO_QUERY_CACHE}`);
					const counts = new Map<string, number>();
					for (const row of catalog.rows) {
						const table = String(row.tableName);
						counts.set(table, (counts.get(table) ?? 0) + 1);
					}
					summary = [...counts.entries()]
						.sort((a, b) => a[0].localeCompare(b[0]))
						.map(([table, columns]) => ({ schema: null, table, columns }));
				} else {
					const tablesResult = await executeQuery(
						cfg ? listTablesSql(cfg) : nativeListTablesSql(org!.mode, org!.schemaAllowlist)
					);
					summary = [];
					for (const r of tablesResult.rows) {
						const table = String(r.name);
						const schema = (r.schema_name ?? r.table_schema ?? null) as string | null;
						let columns = 0;
						try {
							// The row cap goes through the dialect: T-SQL (Fabric/SQL Server) has no LIMIT.
							const probe = cfg
								? `SELECT * FROM ${qualifyTableName(table, cfg, schema)} LIMIT 1`
								: dialectFor(warehouseTypeForMode(org!.mode)).applyRowLimit(
										`SELECT * FROM ${table}`,
										1
									);
							const colResult = await executeQuery(probe);
							columns = colResult.columns.length;
						} catch {
							columns = 0;
						}
						summary.push({ schema, table, columns });
					}
				}

				printResult(
					{
						kind: 'rows',
						columns: [{ name: 'schema' }, { name: 'table' }, { name: 'columns' }],
						rows: summary as unknown as Record<string, unknown>[]
					},
					args.output
				);
				process.exit(0);
			} catch (err) {
				fail(err, args.output);
			}
			break;

		case 'connectors':
			await listConnectors(args.output);
			break;

		case 'models':
			await listModelsCommand(args.output);
			break;

		case 'lineage':
			await lineageCommand(args.lineageArgs, {
				...args.output,
				branch: args.lineageBranch ?? undefined
			});
			break;

		case 'evals':
			await evalsCommand(args.evalsArgs, args.output);
			break;

		case 'validate':
			await validate({ output: args.output, path: args.validatePath ?? undefined });
			break;

		case 'migrate':
			await migrate({
				output: args.output,
				path: args.migratePath ?? undefined,
				dryRun: args.migrateDryRun
			});
			break;

		case 'docs':
			await docs(args.docsSubcommand ?? '', args.docsArgs, args.output);
			break;

		case 'upgrade':
			await upgrade();
			process.exit(0);
			break;

		case 'telemetry': {
			if (args.telemetrySubcommand === 'enable' || args.telemetrySubcommand === 'disable') {
				await setTelemetryEnabled(args.telemetrySubcommand === 'enable');
			}
			const status = await getTelemetryStatus();
			const reason = {
				env: 'EVIDENCE_TELEMETRY_DISABLED or DO_NOT_TRACK is set',
				ci: 'CI environment detected',
				preference: 'disabled with `evidence telemetry disable`',
				default: 'anonymous usage reporting'
			}[status.reason];
			if (args.output.format === 'json' || args.output.format === 'ndjson') {
				printResult({ kind: 'structured', value: status }, args.output);
			} else {
				console.log(`  Telemetry: ${status.enabled ? 'enabled' : 'disabled'} (${reason})`);
				console.log(`  Details:   ${TELEMETRY_DOCS_URL}`);
			}
			process.exit(0);
			break;
		}

		case 'publish':
			console.log(BANNER);
			console.log('  `evidence publish` is deprecated. Evidence deploys from your Git repo now.\n');
			console.log(
				'    1. evidence launch                     connect this project to Studio + GitHub (once)'
			);
			console.log('    2. git commit -am "…" && git push      deploy each change\n');
			process.exit(0);
			break;

		case 'launch':
			await launch({
				name: args.publishName,
				branch: args.branch,
				rootDirectory: args.rootDirectory,
				uploadCredentials: args.uploadCredentials
			});
			// launch handles its own exit codes
			break;

		case 'link':
			await link({
				project: args.linkProject,
				branch: args.branch,
				rootDirectory: args.rootDirectory
			});
			break;

		case 'unlink':
			await unlink({ project: args.linkProject });
			break;

		case 'dev': {
			console.log(BANNER);
			// No auth gate: pages render without data, and queries degrade to a
			// per-query error when unauthenticated — login isn't forced to start.
			// Detect whether we're the compiled binary or running from source.
			// The compiled bundle has process.execPath pointing at itself; running
			// from source via `bun cli/index.ts` has it pointing at the bun runtime.
			const isSource = path.basename(process.execPath).startsWith('bun');
			const open = args.open ?? !isSource;
			if (isSource) {
				const { startDevServer } = await import('./server.dev.ts');
				await startDevServer({ port: args.port, open });
			} else {
				const { startServer } = await import('./server.ts');
				await startServer({ port: args.port, open, host: args.host });
			}
			break;
		}

		case 'serve': {
			console.log(BANNER);
			// Self-hosted serving needs no Studio session, but it does need a direct
			// connector — the managed engine requires WorkOS auth and stays dev-only.
			if (!hasConnectionYaml()) {
				console.error(
					'  ✗ serve requires a connection.yaml (direct connector).\n' +
						'    The managed query engine is not supported for self-hosting.'
				);
				await track('serve_preflight_failed', { reason: 'no_connection_yaml' });
				process.exit(1);
			}
			// EVIDENCE_SERVE is read by the embedded SvelteKit app (hooks, routes,
			// layout data) to strip dev machinery and enforce hardened behavior.
			process.env.EVIDENCE_SERVE = '1';
			const isSource = path.basename(process.execPath).startsWith('bun');
			if (isSource) {
				console.error('  ✗ serve is only available in the compiled CLI binary.');
				process.exit(1);
			}
			const { startServer } = await import('./server.ts');
			await startServer({ port: args.port, open: args.open ?? false, host: args.host });
			await track('cli_command', { command: 'serve' });
			startServeHeartbeat();
			break;
		}
	}
} catch (err) {
	const message = err instanceof Error ? err.message : String(err);
	console.error(`  ✗ ${message}\n`);
	process.exit(1);
}
