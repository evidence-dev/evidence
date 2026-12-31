import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { loadConnectionConfig } from './load-config.ts';

let workDir: string;

beforeEach(async () => {
	workDir = await mkdtemp(path.join(tmpdir(), 'evidence-connection-test-'));
});

afterEach(async () => {
	await rm(workDir, { recursive: true, force: true });
});

async function writeYaml(body: string): Promise<void> {
	await writeFile(path.join(workDir, 'connection.yaml'), body);
}

describe('loadConnectionConfig', () => {
	it('returns null when connection.yaml is absent', async () => {
		expect(await loadConnectionConfig(workDir)).toBeNull();
	});

	describe('snowflake', () => {
		// Required context fields, so each test only spells out what it's about.
		const base = `warehouse: COMPUTE_WH\ndatabase: ANALYTICS\n`;

		it('parses password auth', async () => {
			await writeYaml(
				`type: snowflake\naccount: xy12345.us-east-1\nuser: alice\npassword: hunter2\n${base}`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({
				type: 'snowflake',
				authType: 'password',
				account: 'xy12345.us-east-1',
				username: 'alice',
				password: 'hunter2',
				warehouse: 'COMPUTE_WH'
			});
		});

		it('parses inline private_key (key-pair auth)', async () => {
			// Any unencrypted PEM-shaped string passes — decrypt is a no-op when no BEGIN ENCRYPTED.
			const pem = '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----';
			await writeYaml(
				`type: snowflake\naccount: a\nuser: alice\n${base}private_key: |\n  ${pem.replaceAll('\n', '\n  ')}\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({ type: 'snowflake', authType: 'key_pair', username: 'alice' });
			expect((cfg as { privateKey: string }).privateKey).toContain('BEGIN PRIVATE KEY');
		});

		it('rejects both password and private_key', async () => {
			await writeYaml(
				`type: snowflake\naccount: a\nuser: alice\n${base}password: p\nprivate_key: k\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(
				/Provide only one of: password, private_key, private_key_path/
			);
		});

		it('rejects neither password nor key', async () => {
			await writeYaml(`type: snowflake\naccount: a\nuser: alice\n${base}`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(
				/Provide one of: password, private_key, private_key_path/
			);
		});

		it('back-compat: legacy `schema: <string>` wraps to environments.production', async () => {
			await writeYaml(
				`type: snowflake\naccount: a\nuser: alice\npassword: p\n${base}schema: ANALYTICS_DEV\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect((cfg as { schema?: string }).schema).toBe('ANALYTICS_DEV');
		});

		it('accepts structured schemas object', async () => {
			await writeYaml(
				`type: snowflake\naccount: a\nuser: alice\npassword: p\n${base}schema:\n  production: PROD\n  devSchemas: [DEV_A, DEV_B]\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			// Resolver picks production unless overridden.
			expect((cfg as { schema?: string }).schema).toBe('PROD');
		});
	});

	describe('bigquery', () => {
		const validKeyfileJson = {
			type: 'service_account',
			project_id: 'p',
			client_email: 'sa@p.iam.gserviceaccount.com',
			private_key: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----\n'
		};

		it('parses inline keyfile_json (object form)', async () => {
			await writeYaml(
				`type: bigquery\nproject: my-gcp-project\ndataset: analytics\ndatasets: [analytics]\nkeyfile_json:\n  ${Object.entries(
					validKeyfileJson
				)
					.map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
					.join('\n  ')}\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({
				type: 'bigquery',
				projectId: 'my-gcp-project',
				defaultDataset: 'analytics',
				datasets: ['analytics']
			});
		});

		it('parses keyfile_json given as a JSON string', async () => {
			await writeYaml(
				`type: bigquery\nproject: p\ndatasets: [d]\nkeyfile_json: '${JSON.stringify(validKeyfileJson)}'\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({ type: 'bigquery', projectId: 'p' });
		});

		it('resolves keyfile path relative to cwd', async () => {
			await writeFile(path.join(workDir, 'sa.json'), JSON.stringify(validKeyfileJson));
			await writeYaml(`type: bigquery\nproject: p\ndatasets: [d]\nkeyfile: ./sa.json\n`);
			const cfg = await loadConnectionConfig(workDir);
			expect(
				(cfg as { serviceAccountJson: { client_email: string } }).serviceAccountJson.client_email
			).toBe(validKeyfileJson.client_email);
		});

		it('rejects when no auth method is present', async () => {
			await writeYaml(`type: bigquery\nproject: p\ndatasets: [d]\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(
				/Provide one of: keyfile_json, keyfile, adc/
			);
		});

		it('resolves adc: true without a key', async () => {
			await writeYaml(`type: bigquery\nproject: p\nlocation: EU\ndatasets: [d]\nadc: true\n`);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toEqual({
				type: 'bigquery',
				authType: 'adc',
				projectId: 'p',
				location: 'EU',
				defaultDataset: undefined,
				datasets: ['d']
			});
		});

		it('rejects adc combined with a keyfile', async () => {
			await writeYaml(`type: bigquery\nproject: p\ndatasets: [d]\nadc: true\nkeyfile: ./sa.json\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/Provide only one of/);
		});

		it('rejects adc: false', async () => {
			await writeYaml(`type: bigquery\nproject: p\ndatasets: [d]\nadc: false\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow();
		});
	});

	describe('clickhouse', () => {
		it('parses a Cloud config (TLS on 8443, default user/database)', async () => {
			await writeYaml(`type: clickhouse\nhost: abc.clickhouse.cloud\npassword: pw\n`);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toEqual({
				type: 'clickhouse',
				url: 'https://abc.clickhouse.cloud:8443',
				username: 'default',
				password: 'pw',
				accessToken: undefined,
				database: 'default',
				databases: []
			});
		});

		it('carries a databases allowlist through', async () => {
			await writeYaml(
				`type: clickhouse\nhost: abc.clickhouse.cloud\npassword: pw\ndatabases:\n  - analytics\n  - raw\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({ type: 'clickhouse', databases: ['analytics', 'raw'] });
		});

		it('honors username, database, and self-hosted plain HTTP', async () => {
			await writeYaml(
				`type: clickhouse\nhost: localhost\nport: 8123\nsecure: false\nusername: alice\npassword: pw\ndatabase: analytics\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({
				url: 'http://localhost:8123',
				username: 'alice',
				database: 'analytics'
			});
		});

		it('parses access_token (Cloud JWT) auth', async () => {
			await writeYaml(`type: clickhouse\nhost: abc.clickhouse.cloud\naccess_token: jwt\n`);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({ type: 'clickhouse', accessToken: 'jwt', password: undefined });
		});

		it('rejects a host with a protocol prefix', async () => {
			await writeYaml(`type: clickhouse\nhost: https://abc.clickhouse.cloud\npassword: pw\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/hostname only/);
		});

		it('rejects providing neither password nor access_token', async () => {
			await writeYaml(`type: clickhouse\nhost: abc.clickhouse.cloud\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/Provide one of/);
		});
	});

	describe('fabric', () => {
		const validBody =
			`type: fabric\n` +
			`server: abc123.datawarehouse.fabric.microsoft.com\n` +
			`database: analytics\n` +
			`tenantId: 11111111-1111-1111-1111-111111111111\n` +
			`clientId: 22222222-2222-2222-2222-222222222222\n` +
			`clientSecret: shhh\n`;

		it('parses service-principal config', async () => {
			await writeYaml(validBody);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({
				type: 'fabric',
				server: 'abc123.datawarehouse.fabric.microsoft.com',
				database: 'analytics',
				tenantId: '11111111-1111-1111-1111-111111111111',
				clientId: '22222222-2222-2222-2222-222222222222',
				clientSecret: 'shhh'
			});
		});

		it('rejects a missing clientSecret', async () => {
			await writeYaml(
				`type: fabric\nserver: abc123.datawarehouse.fabric.microsoft.com\ndatabase: analytics\ntenantId: t\nclientId: c\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/clientSecret/);
		});

		it('rejects a server given as a URL', async () => {
			await writeYaml(validBody.replace('server: abc123', 'server: https://abc123'));
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/server/);
		});
	});

	describe('sqlserver', () => {
		const validBody =
			`type: sqlserver\n` +
			`server: sql.octocorp.example\n` +
			`database: analytics\n` +
			`user: evidence_reader\n` +
			`password: shhh\n`;

		it('parses SQL-login config with secure defaults', async () => {
			await writeYaml(validBody);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({
				type: 'sqlserver',
				server: 'sql.octocorp.example',
				port: 1433,
				database: 'analytics',
				user: 'evidence_reader',
				password: 'shhh',
				encrypt: true,
				trustServerCertificate: false,
				schema: 'dbo'
			});
			expect(cfg).not.toHaveProperty('ca');
		});

		it('reads ssl_ca_path relative to the project into ca', async () => {
			await writeFile(path.join(workDir, 'ca.pem'), 'PEM-CONTENT');
			await writeYaml(`${validBody}ssl_ca_path: ca.pem\n`);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({ type: 'sqlserver', ca: 'PEM-CONTENT' });
		});

		it('accepts a Studio-style session_context block', async () => {
			await writeYaml(
				`${validBody}session_context:\n  - contextKey: user_email\n    evidenceVariable: user.email\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg?.type).toBe('sqlserver');
		});

		it('rejects a missing password', async () => {
			await writeYaml(validBody.replace('password: shhh\n', ''));
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/password/);
		});

		it('rejects a connection string in server', async () => {
			await writeYaml(
				validBody.replace('server: sql.octocorp.example', 'server: "Server=sql;Database=dw"')
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/server/);
		});
	});

	describe('athena', () => {
		const validBody = `type: athena\nregion_name: us-east-1\nschema: analytics\n`;

		it('parses a default-chain config with dbt-athena defaults', async () => {
			await writeYaml(validBody);
			expect(await loadConnectionConfig(workDir)).toEqual({
				type: 'athena',
				region: 'us-east-1',
				workGroup: 'primary',
				catalog: 'awsdatacatalog',
				schema: 'analytics',
				schemas: [],
				resultReuseMinutes: 60
			});
		});

		it('resolves static keys and an assumed role', async () => {
			await writeYaml(
				`${validBody}aws_access_key_id: AKIAEXAMPLE\naws_secret_access_key: shhh\nrole_arn: arn:aws:iam::123456789012:role/evidence\n`
			);
			expect(await loadConnectionConfig(workDir)).toMatchObject({
				accessKeyId: 'AKIAEXAMPLE',
				secretAccessKey: 'shhh',
				roleArn: 'arn:aws:iam::123456789012:role/evidence'
			});
		});

		it('rejects an access key without its secret', async () => {
			await writeYaml(`${validBody}aws_access_key_id: AKIAEXAMPLE\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/aws_secret_access_key/);
		});
	});

	describe('coupler-io', () => {
		it('parses a dataset map and defaults to the production API host', async () => {
			await writeYaml(
				`type: coupler-io\ntoken: t0k\nworkspace_id: 1042\ndatasets:\n  funnel: 1654ea41-37bf-48b2-8256-87c5ea3c5a90\n`
			);
			expect(await loadConnectionConfig(workDir)).toEqual({
				type: 'coupler-io',
				token: 't0k',
				workspaceId: '1042',
				apiHost: 'https://api.coupler.io',
				tables: { funnel: '1654ea41-37bf-48b2-8256-87c5ea3c5a90' },
				maxConcurrentRequests: 4
			});
		});

		it('accepts max_concurrent_requests and rejects out-of-range values', async () => {
			await writeYaml(
				`type: coupler-io\ntoken: t\nworkspace_id: "9"\nmax_concurrent_requests: 10\n`
			);
			expect(await loadConnectionConfig(workDir)).toMatchObject({ maxConcurrentRequests: 10 });
			await writeYaml(
				`type: coupler-io\ntoken: t\nworkspace_id: "9"\nmax_concurrent_requests: 0\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/max_concurrent_requests/);
		});

		it('accepts an API host override and strips trailing slashes', async () => {
			await writeYaml(
				`type: coupler-io\ntoken: t\nworkspace_id: "9"\napi_host: https://api.eu.coupler.io/\n`
			);
			expect(await loadConnectionConfig(workDir)).toMatchObject({
				apiHost: 'https://api.eu.coupler.io',
				tables: {}
			});
		});

		it('rejects a non-https host', async () => {
			await writeYaml(
				`type: coupler-io\ntoken: t\nworkspace_id: "9"\napi_host: http://api.coupler.io\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/api_host/);
		});

		it.each([
			'https://evil.test',
			'https://coupler.io.evil.test',
			'https://evilcoupler.io',
			'https://api.coupler.io/v1',
			'https://api.coupler.io:8443'
		])('rejects a host outside Coupler.io: %s', async (host) => {
			await writeYaml(`type: coupler-io\ntoken: t\nworkspace_id: "9"\napi_host: ${host}\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/api_host/);
		});

		it('rejects table names that are not simple identifiers', async () => {
			await writeYaml(
				`type: coupler-io\ntoken: t\nworkspace_id: "9"\ndatasets:\n  "my table": abc\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(/datasets/);
		});

		describe('keyfile', () => {
			async function writeKeyfile(body: unknown): Promise<void> {
				await writeFile(path.join(workDir, 'coupler-io-api.json'), JSON.stringify(body));
			}

			it('reads the token and API host from the key file', async () => {
				// query_host is left over from the pre-v1 query endpoint; it's ignored.
				await writeKeyfile({
					token: 'from-file',
					api_host: 'https://api.eu.coupler.io',
					query_host: 'https://services.eu.coupler.io'
				});
				await writeYaml(`type: coupler-io\nkeyfile: ./coupler-io-api.json\nworkspace_id: "9"\n`);
				expect(await loadConnectionConfig(workDir)).toMatchObject({
					token: 'from-file',
					apiHost: 'https://api.eu.coupler.io'
				});
				expect(await loadConnectionConfig(workDir)).not.toHaveProperty('queryHost');
			});

			it('lets connection.yaml api_host override the key file, and defaults to production', async () => {
				await writeKeyfile({ token: 't', api_host: 'https://api.eu.coupler.io' });
				await writeYaml(
					`type: coupler-io\nkeyfile: coupler-io-api.json\nworkspace_id: "9"\napi_host: https://api.us.coupler.io\n`
				);
				expect(await loadConnectionConfig(workDir)).toMatchObject({
					apiHost: 'https://api.us.coupler.io'
				});
				await writeKeyfile({ token: 't' });
				await writeYaml(`type: coupler-io\nkeyfile: coupler-io-api.json\nworkspace_id: "9"\n`);
				expect(await loadConnectionConfig(workDir)).toMatchObject({
					apiHost: 'https://api.coupler.io'
				});
			});

			it('rejects a key file host outside Coupler.io', async () => {
				await writeKeyfile({ token: 't', api_host: 'https://evil.test' });
				await writeYaml(`type: coupler-io\nkeyfile: coupler-io-api.json\nworkspace_id: "9"\n`);
				await expect(loadConnectionConfig(workDir)).rejects.toThrow(/keyfile.*api_host/);
			});

			it('rejects a key file without a token', async () => {
				await writeKeyfile({ hostname: 'coupler.io' });
				await writeYaml(`type: coupler-io\nkeyfile: coupler-io-api.json\nworkspace_id: "9"\n`);
				await expect(loadConnectionConfig(workDir)).rejects.toThrow(/keyfile.*token/);
			});

			it('rejects both token and keyfile', async () => {
				await writeYaml(`type: coupler-io\ntoken: t\nkeyfile: k.json\nworkspace_id: "9"\n`);
				await expect(loadConnectionConfig(workDir)).rejects.toThrow(/only one of: token, keyfile/);
			});

			it('rejects neither token nor keyfile', async () => {
				await writeYaml(`type: coupler-io\nworkspace_id: "9"\n`);
				await expect(loadConnectionConfig(workDir)).rejects.toThrow(/one of: token, keyfile/);
			});
		});
	});

	it('rejects unknown type', async () => {
		await writeYaml(`type: teradata\n`);
		await expect(loadConnectionConfig(workDir)).rejects.toThrow(/unsupported type/);
	});

	describe('parse error sanitization', () => {
		it('omits source excerpts and secrets from YAML syntax errors while preserving reason and location', async () => {
			await writeYaml(
				`type: snowflake\npassword: super-secret-hunter2\n  bad_indent: [unclosed\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toSatisfy((err: unknown) => {
				const message = (err as Error).message;
				expect(message).toBe(
					'Failed to parse connection.yaml: bad indentation of a mapping entry at line 3, column 13'
				);
				expect(message).not.toContain('super-secret-hunter2');
				expect(message).not.toContain('password:');
				expect(message).not.toContain('bad_indent');
				return true;
			});
		});

		it('omits secret tokens from malformed inline keyfile_json errors', async () => {
			await writeYaml(
				`type: bigquery\nproject: p\ndatasets: [d]\nkeyfile_json: '{"private_key": super-secret-hunter2}'\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toSatisfy((err: unknown) => {
				const message = (err as Error).message;
				expect(message).toBe('connection.yaml: keyfile_json string is not valid JSON');
				expect(message).not.toContain('super-secret-hunter2');
				return true;
			});
		});

		it('omits secret tokens from malformed keyfile on disk', async () => {
			await writeFile(path.join(workDir, 'sa.json'), '{"private_key": super-secret-hunter2}');
			await writeYaml(`type: bigquery\nproject: p\ndatasets: [d]\nkeyfile: ./sa.json\n`);
			await expect(loadConnectionConfig(workDir)).rejects.toSatisfy((err: unknown) => {
				const message = (err as Error).message;
				expect(message).toBe('keyfile "./sa.json" is not valid JSON');
				expect(message).not.toContain('super-secret-hunter2');
				return true;
			});
		});
	});

	describe('env interpolation', () => {
		it('substitutes ${VAR} from the environment', async () => {
			process.env.SERVE_TEST_CH_PASSWORD = 'hunter2';
			try {
				await writeYaml(
					`type: clickhouse\nhost: localhost\nport: 8123\nuser: default\npassword: \${SERVE_TEST_CH_PASSWORD}\ndatabase: default\n`
				);
				const cfg = await loadConnectionConfig(workDir);
				expect(cfg).toMatchObject({ type: 'clickhouse', password: 'hunter2' });
			} finally {
				delete process.env.SERVE_TEST_CH_PASSWORD;
			}
		});

		it('fails fast naming the unset variable', async () => {
			await writeYaml(
				`type: clickhouse\nhost: localhost\nport: 8123\nuser: default\npassword: \${SERVE_TEST_UNSET_VAR}\ndatabase: default\n`
			);
			await expect(loadConnectionConfig(workDir)).rejects.toThrow(
				'connection.yaml: ${SERVE_TEST_UNSET_VAR} references unset environment variable SERVE_TEST_UNSET_VAR'
			);
		});

		it('leaves non-matching text (lowercase, no braces) untouched', async () => {
			await writeYaml(
				`type: clickhouse\nhost: local$host\nport: 8123\nuser: default\npassword: $not_interp\ndatabase: default\n`
			);
			const cfg = await loadConnectionConfig(workDir);
			expect(cfg).toMatchObject({
				url: expect.stringContaining('local$host'),
				password: '$not_interp'
			});
		});

		it('preserves secrets containing YAML-significant text verbatim', async () => {
			// Pre-parse interpolation would truncate at `#` or misparse `: ` — a
			// real warehouse password can contain either.
			process.env.SERVE_TEST_CH_PASSWORD = 'p#ss: w0rd';
			try {
				await writeYaml(
					`type: clickhouse\nhost: localhost\nport: 8123\nuser: default\npassword: \${SERVE_TEST_CH_PASSWORD}\ndatabase: default\n`
				);
				const cfg = await loadConnectionConfig(workDir);
				expect(cfg).toMatchObject({ password: 'p#ss: w0rd' });
			} finally {
				delete process.env.SERVE_TEST_CH_PASSWORD;
			}
		});

		it('preserves YAML-literal-looking secrets as strings', async () => {
			process.env.SERVE_TEST_CH_PASSWORD = 'true';
			try {
				await writeYaml(
					`type: clickhouse\nhost: localhost\nport: 8123\nuser: default\npassword: \${SERVE_TEST_CH_PASSWORD}\ndatabase: default\n`
				);
				const cfg = await loadConnectionConfig(workDir);
				expect(cfg).toMatchObject({ password: 'true' });
			} finally {
				delete process.env.SERVE_TEST_CH_PASSWORD;
			}
		});
	});
});
