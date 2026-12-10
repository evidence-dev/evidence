import { schemaAllowlist } from '@evidence/core/connectors/schema-allowlist';
import type { ConnectionConfig } from './types';

export function cliSchemaAllowlist(config: ConnectionConfig | null | undefined): string[] {
	if (config?.type === 'snowflake') {
		const schemas = [config.schema, ...(config.devSchemas ?? [])].filter((s): s is string => !!s);
		return [...new Set(schemas.map(snowflakeSchemaName))];
	}
	return config ? schemaAllowlist(config.type, config) : [];
}

// INFORMATION_SCHEMA stores unquoted identifiers uppercased, so `schema: reporting` must match REPORTING.
function snowflakeSchemaName(schema: string): string {
	if (schema.length > 1 && schema.startsWith('"') && schema.endsWith('"')) {
		return schema.slice(1, -1).replaceAll('""', '"');
	}
	return schema.toUpperCase();
}
