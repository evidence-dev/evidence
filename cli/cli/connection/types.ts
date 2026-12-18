/**
 * Local warehouse connection config (connection.yaml).
 *
 * Schema is dbt-shaped (single target, project-local) so dbt users can
 * largely copy-paste their existing profile. If a connection.yaml exists
 * at the project root, the CLI uses it to query the warehouse directly.
 * If absent, the CLI falls back to the managed query engine.
 */

import type { SnowflakeCredentials } from '@evidence/core/connectors/snowflake/credentials';
import type { BigQueryCredentials } from '@evidence/core/connectors/bigquery/credentials';
import type { ClickHouseCredentials } from '@evidence/core/connectors/clickhouse/credentials';
import type { FabricCredentials } from '@evidence/core/connectors/fabric/credentials';
import type { SqlServerCredentials } from '@evidence/core/connectors/sqlserver/credentials';
import type { DatabricksCredentials } from '@evidence/core/connectors/databricks/credentials';
import type { PostgresCredentials } from '@evidence/core/connectors/postgres/credentials';
import type { CubeCredentials } from '@evidence/core/connectors/cube/credentials';
import type { RedshiftCredentials } from '@evidence/core/connectors/redshift/credentials';
import type { MotherduckCredentials } from '@evidence/core/connectors/motherduck/credentials';
import type { AthenaCredentials } from '@evidence/core/connectors/athena/credentials';
import type { CouplerIoCredentials } from '@evidence/core/connectors/coupler-io/credentials';
import type { Column } from '@evidence/core/user-components/interfaces/query-service';

// `devSchemas` isn't a credential; the schema browser lists them alongside production, as Studio does.
export type SnowflakeConnectionConfig = {
	type: 'snowflake';
	devSchemas?: string[];
} & SnowflakeCredentials;

// `datasets` isn't a credential, but Metadata needs it to introspect INFORMATION_SCHEMA.
export type BigQueryConnectionConfig = {
	type: 'bigquery';
	datasets: string[];
} & BigQueryCredentials;

export type ClickHouseConnectionConfig = { type: 'clickhouse' } & ClickHouseCredentials;

export type FabricConnectionConfig = { type: 'fabric' } & FabricCredentials;

export type SqlServerConnectionConfig = { type: 'sqlserver' } & SqlServerCredentials;

export type DatabricksConnectionConfig = { type: 'databricks' } & DatabricksCredentials;

export type PostgresConnectionConfig = { type: 'postgres' } & PostgresCredentials;

// Cube's SQL API is Postgres-wire, so it shares the resolved credential shape.
export type CubeConnectionConfig = { type: 'cube' } & CubeCredentials;

// Redshift is Postgres-wire, so it shares the resolved credential shape.
export type RedshiftConnectionConfig = { type: 'redshift' } & RedshiftCredentials;

export type MotherDuckConnectionConfig = { type: 'motherduck' } & MotherduckCredentials;

export type AthenaConnectionConfig = { type: 'athena' } & AthenaCredentials;

export type CouplerIoConnectionConfig = { type: 'coupler-io' } & CouplerIoCredentials;

export type ConnectionConfig =
	| SnowflakeConnectionConfig
	| BigQueryConnectionConfig
	| ClickHouseConnectionConfig
	| FabricConnectionConfig
	| SqlServerConnectionConfig
	| DatabricksConnectionConfig
	| PostgresConnectionConfig
	| CubeConnectionConfig
	| RedshiftConnectionConfig
	| MotherDuckConnectionConfig
	| AthenaConnectionConfig
	| CouplerIoConnectionConfig;

export type QueryColumn = Column;

export interface QueryResult {
	rows: Record<string, unknown>[];
	columns: Column[];
}
