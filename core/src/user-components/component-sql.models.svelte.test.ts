// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import Markdoc, { type Tag } from '@markdoc/markdoc';
import { Filters } from '../Filters.svelte';
import type { FilterDeps } from '../Filter.svelte';
import { InlineQueries } from './common/inline-queries';
import { VariableProcessor } from '../filter-variables/VariableProcessor';
import { MetricsCatalog } from '../metrics/metrics-catalog';
import { SnowflakeDialect } from '../sql-dialect';
import { DEFAULT_PROJECT_SETTINGS } from './interfaces/project-settings';
import { generateSQLQuery, type SQLQueryConfig } from './common/sql-options';
import { process as processMarkdoc } from './Renderer/MarkdocProcessor/process-markdoc';
import { createModelsFromTree } from './createModelsFromTree';
import type { QueryDependencies } from '../Query.svelte';
import type { UserComponent } from './types';
import { componentSqlEnv, type ComponentQuery, type ComponentSql } from './component-sql';
import { SALES_METRICS } from '../test-utils/component-sql';
import { walkTree } from './Renderer/MarkdocProcessor/walkTree';
import { PointLayerModel } from './tags/map/point_layer/PointLayerModel.svelte';
import { HeatmapLayerModel } from './tags/map/heatmap_layer/HeatmapLayerModel.svelte';
import { AreaLayerModel } from './tags/map/area_layer/AreaLayerModel.svelte';
import { pointLayerSql } from './tags/map/point_layer/sql';
import { heatmapLayerSql } from './tags/map/heatmap_layer/sql';
import { areaLayerSql } from './tags/map/area_layer/sql';
import { schema as pointLayerSchema } from './tags/map/point_layer/schema';
import { schema as heatmapLayerSchema } from './tags/map/heatmap_layer/schema';
import { schema as areaLayerSchema } from './tags/map/area_layer/schema';

const userComponents = import.meta.glob<UserComponent>('./tags/**/user-component.ts', {
	eager: true,
	import: 'userComponent'
});

// Not the defaults, so a Model that ignored its deps would send different SQL.
const dialect = new SnowflakeDialect();
const projectSettings = {
	...DEFAULT_PROJECT_SETTINGS,
	first_day_of_week: 'sunday' as const,
	computedDefaultDateRangeEnd: '2026-06-30'
};
const anchorDate = new Date('2026-06-30T00:00:00');

type ModelUnderTest = {
	queries?: readonly ComponentQuery[];
	attributes: Record<string, unknown>;
	sqlProps?: unknown;
	sqlState?: unknown;
	query?: { dataQuery?: string };
};

function page(markdown: string) {
	const filters = new Filters({
		url: undefined,
		updateUrl: undefined,
		projectSettings: undefined,
		dialect,
		language: undefined
	} as FilterDeps);
	const inlineQueries = new InlineQueries({ filterContexts: [filters] }, {});
	const metricsCatalog = new MetricsCatalog({ 'sales.yaml': SALES_METRICS });
	const { tree, validationErrors } = processMarkdoc(markdown, {
		filters,
		inlineQueries,
		dialect,
		isQueryEngineV3: () => false
	} as never);
	const deps: QueryDependencies = {
		connection: { id: 'default', type: 'snowflake', dialect, query: async () => ({}) as never },
		filterContexts: [undefined, filters],
		inlineQueries,
		projectSettings: () => projectSettings,
		defaultRefreshInterval: undefined,
		isQueryEngineV3: () => false,
		metricsCatalog
	} as QueryDependencies;
	const models = createModelsFromTree(tree, validationErrors, deps, undefined, metricsCatalog);
	// What a correctly wired Model's env should be, built from the page context alone.
	const env = componentSqlEnv({
		variableProcessor: new VariableProcessor([filters], inlineQueries, undefined, dialect, false),
		dialect,
		metricsCatalog,
		projectSettings,
		filterContexts: [undefined, filters],
		inlineQueries,
		anchorDate
	});
	const dataSql = (config: SQLQueryConfig | string) =>
		typeof config === 'string'
			? config
			: generateSQLQuery(
					{ ...config, page_size: undefined, offset: undefined },
					[undefined, filters],
					inlineQueries,
					anchorDate,
					'sunday',
					dialect
				).sql;
	return { tree, deps, models, env, dataSql, filters, inlineQueries, metricsCatalog };
}

const cases = Object.entries(userComponents).flatMap(([file, component]) => {
	const sql = (component as { sql?: ComponentSql<never, never> }).sql;
	if (!component.Model || !sql) return [];
	const name = file.slice('./tags/'.length, -'/user-component.ts'.length).split('/').pop()!;
	return (component.schema.examples ?? []).map((example, i) => ({
		name,
		title: example.title ?? `example ${i + 1}`,
		markdown: example.example,
		sql,
		Model: component.Model as unknown as abstract new (...args: never[]) => unknown
	}));
});

describe('Models send the SQL their component contract computes', () => {
	it('covers every Model-backed tag', () => {
		expect(new Set(cases.map((c) => c.name)).size).toBeGreaterThanOrEqual(8);
	});

	it.each(cases)('$name: $title', ({ markdown, sql, Model }) => {
		const cleanup = $effect.root(() => {
			const { models, env, dataSql } = page(markdown);
			const checked = Object.values(models)
				.filter((m) => m instanceof Model)
				.map((m) => m as unknown as ModelUnderTest)
				.filter((m) => m.queries !== undefined);
			expect(checked.length).toBeGreaterThan(0);
			for (const model of checked) {
				const isTable = model.sqlProps !== undefined;
				const expected = sql.queries(
					(isTable ? model.sqlProps : model.attributes) as never,
					env,
					(isTable ? model.sqlState : undefined) as never
				);
				expect(model.queries!.map((q) => [q.role, dataSql(q.config)])).toEqual(
					expected.map((q) => [q.role, dataSql(q.config)])
				);
				const data = expected.find((q) => q.role === 'data');
				if (data && model.query) expect(model.query.dataQuery).toBe(dataSql(data.config));
			}
		});
		cleanup();
	});
});

// Map.svelte builds these itself, on the default connection, with no variable processor.
const mapLayers = [
	{
		name: 'point_layer',
		schema: pointLayerSchema,
		sql: pointLayerSql,
		build: (attrs: () => never, deps: QueryDependencies) => new PointLayerModel(attrs, deps, 0)
	},
	{
		name: 'heatmap_layer',
		schema: heatmapLayerSchema,
		sql: heatmapLayerSql,
		build: (attrs: () => never, deps: QueryDependencies) => new HeatmapLayerModel(attrs, deps, 0)
	},
	{
		name: 'area_layer',
		schema: areaLayerSchema,
		sql: areaLayerSql,
		build: (attrs: () => never, deps: QueryDependencies) =>
			new AreaLayerModel(attrs, deps, () => [], 0)
	}
].flatMap((layer) =>
	(layer.schema.examples ?? []).map((example, i) => ({
		...layer,
		title: example.title ?? `example ${i + 1}`,
		markdown: example.example
	}))
);

describe('Map layers send the SQL their component contract computes', () => {
	it.each(mapLayers)('$name: $title', ({ name, sql, build, markdown }) => {
		const cleanup = $effect.root(() => {
			const { tree, deps, dataSql, filters, inlineQueries, metricsCatalog } = page(markdown);
			const env = componentSqlEnv({
				variableProcessor: null,
				dialect,
				metricsCatalog,
				projectSettings,
				filterContexts: [undefined, filters],
				inlineQueries
			});
			const tags = [...walkTree(tree)]
				.map(({ node }) => node)
				.filter((node): node is Tag => Markdoc.Tag.isTag(node) && node.name === name);
			expect(tags.length).toBeGreaterThan(0);
			for (const tag of tags) {
				const layer = build(() => tag.attributes as never, deps);
				const data = sql.queries(tag.attributes as never, env, undefined as never);
				const expected = data.find((q) => q.role === 'data');
				expect(layer.query.dataQuery).toBe(expected ? dataSql(expected.config) : undefined);
			}
		});
		cleanup();
	});
});
