import { schemaAllowlist } from '@evidence/core/connectors/schema-allowlist';
import type { ConnectionConfig } from './types';

export function cliSchemaAllowlist(config: ConnectionConfig | null | undefined): string[] {
	if (config?.type === 'snowflake') return config.schema ? [config.schema] : [];
	return config ? schemaAllowlist(config.type, config) : [];
}
