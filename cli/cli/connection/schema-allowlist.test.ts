import { describe, it, expect } from 'vitest';
import { cliSchemaAllowlist } from './schema-allowlist';
import type { SnowflakeConnectionConfig } from './types';

const sf = (schema?: string, devSchemas?: string[]): SnowflakeConnectionConfig => ({
	type: 'snowflake',
	authType: 'password',
	account: 'xy12345.us-east-1',
	username: 'user',
	password: 'pw',
	warehouse: 'WH',
	database: 'DB',
	schema,
	devSchemas
});

describe('cliSchemaAllowlist', () => {
	it('scopes Snowflake to the connection schema', () => {
		expect(cliSchemaAllowlist(sf('REPORTING'))).toEqual(['REPORTING']);
	});

	it('uppercases an unquoted schema the way Snowflake resolves it', () => {
		expect(cliSchemaAllowlist(sf('reporting'))).toEqual(['REPORTING']);
	});

	it('keeps a quoted schema case-sensitive', () => {
		expect(cliSchemaAllowlist(sf('"Reporting"'))).toEqual(['Reporting']);
	});

	it('includes developer schemas alongside production', () => {
		expect(cliSchemaAllowlist(sf('reporting', ['dev_alice', 'REPORTING']))).toEqual([
			'REPORTING',
			'DEV_ALICE'
		]);
	});

	it('leaves Snowflake unscoped without a schema', () => {
		expect(cliSchemaAllowlist(sf())).toEqual([]);
	});
});
