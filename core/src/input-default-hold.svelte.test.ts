// @vitest-environment jsdom
// Queries that read an input still choosing its `select_first` default hold instead of running
// with it empty. The dropdown component itself is covered in Dropdown.default-hold.svelte.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { sqlFixture, type SqlFixtureOptions } from './test-utils/component-sql';
import { generateSQLQuery, type SQLQueryConfig } from './user-components/common/sql-options';
import { processColumnExpression } from './user-components/common/sql-expression-utils';
import { Query, type QueryDependencies } from './Query.svelte';
import type { ComponentQuery } from './user-components/component-sql';
import { repeatSql, type RepeatSqlProps } from './user-components/tags/repeat/sql';
import { histogramSql, type HistogramSqlProps } from './user-components/tags/histogram/sql';
import {
	dimensionGridSql,
	type DimensionGridSqlProps
} from './user-components/tags/dimension_grid/sql';
import { dropdownSql, type DropdownSqlProps } from './user-components/tags/dropdown/sql';

/** A page with a `select_first` fund dropdown that hasn't picked yet, and a SQL block reading it. */
function page(options: Pick<SqlFixtureOptions, 'holdForInputDefaults'> = {}) {
	const fixture = sqlFixture({
		holdForInputDefaults: true,
		...options,
		dropdowns: {
			fund: { value: undefined, column: 'fund' },
			company: { value: undefined, column: 'company' }
		},
		inlineQueries: { fund_kpis: 'select * from csql.kpis where fund = {{fund}}' }
	});
	const fund = fixture.filters.get('fund')!;
	let awaiting = $state(true);
	fund.awaitDefault(() => awaiting);
	const pick = (value: string) => {
		fund.setDefault(value);
		awaiting = false;
	};
	const pending = (queries: readonly ComponentQuery<SQLQueryConfig | string>[]) =>
		queries.length === 0 ||
		queries.every(
			({ config }) =>
				typeof config !== 'string' &&
				generateSQLQuery(config, [fixture.filters], fixture.inlineQueries).pending === true
		);
	return { ...fixture, fund, pick, pending };
}

describe('repeat', () => {
	const queries = (p: ReturnType<typeof page>, props: Record<string, unknown>) =>
		repeatSql.queries(
			{ id: 'r', column: 'company', ...props } as unknown as RepeatSqlProps,
			p.env,
			undefined
		);

	it('holds while a `filters` input chooses, then runs once filtered', () => {
		const p = page();
		const props = { data: 'csql.companies', filters: ['fund'] };
		expect(p.pending(queries(p, props))).toBe(true);

		p.pick('MEP Fund IV');
		expect(p.pending(queries(p, props))).toBe(false);
		expect(p.render(queries(p, props))).toContain("'MEP Fund IV'");
	});

	it('holds while its inline query reads an input that is choosing', () => {
		const p = page();
		expect(p.pending(queries(p, { data: 'fund_kpis' }))).toBe(true);
		p.pick('MEP Fund IV');
		expect(p.render(queries(p, { data: 'fund_kpis' }))).toContain("'MEP Fund IV'");
	});

	it('keeps an input that already has a value in its filter once released', () => {
		const p = page();
		p.filters.get('company')!.setDefault('Acme');
		const props = { data: 'csql.companies', filters: ['company', 'fund'] };
		expect(p.pending(queries(p, props))).toBe(true);
		p.pick('MEP Fund IV');
		const sql = p.render(queries(p, props));
		expect(sql).toContain("'Acme'");
		expect(sql).toContain("'MEP Fund IV'");
	});

	it('runs as today without the rollout flag', () => {
		const p = page({ holdForInputDefaults: false });
		expect(p.pending(queries(p, { data: 'csql.companies', filters: ['fund'] }))).toBe(false);
	});
});

describe('histogram', () => {
	const queries = (p: ReturnType<typeof page>, props: Record<string, unknown>) =>
		histogramSql.queries(
			{ value: 'irr', ...props } as unknown as HistogramSqlProps,
			p.env,
			undefined
		);

	it.each([
		['a `filters` input', { data: 'csql.kpis', filters: ['fund'] }],
		['its inline query', { data: 'fund_kpis' }]
	])('holds while %s is choosing, then runs with the value', (_, props) => {
		const p = page();
		expect(queries(p, props)).toEqual([]);
		p.pick('MEP Fund IV');
		expect(p.render(queries(p, props))).toContain("'MEP Fund IV'");
	});

	it('runs as today without the rollout flag', () => {
		const p = page({ holdForInputDefaults: false });
		expect(queries(p, { data: 'csql.kpis', filters: ['fund'] })).not.toEqual([]);
	});
});

describe('dimension_grid', () => {
	const queries = (p: ReturnType<typeof page>, props: Record<string, unknown>) =>
		dimensionGridSql.queries(
			{ id: 'g', dimensions: ['region'], ...props } as unknown as DimensionGridSqlProps,
			p.env,
			undefined
		);

	it.each([
		['a `filters` input', { data: 'csql.kpis', filters: ['fund'] }],
		['its inline query', { data: 'fund_kpis' }]
	])('holds while %s is choosing, then runs with the value', (_, props) => {
		const p = page();
		expect(queries(p, props)).toEqual([]);
		p.pick('MEP Fund IV');
		expect(p.render(queries(p, props))).toContain("'MEP Fund IV'");
	});
});

describe("a dropdown's own options", () => {
	const queries = (p: ReturnType<typeof page>, waitBefore: number | undefined) =>
		dropdownSql.queries(
			{
				id: 'company',
				data: 'csql.companies',
				value_column: 'company',
				filters: ['fund']
			} as unknown as DropdownSqlProps,
			p.env,
			{ selected: [], search: '', waitBefore }
		);

	it('wait on an earlier input that is choosing, then load filtered by its value', () => {
		const p = page();
		const company = p.filters.get('company')!;
		expect(company.creationOrder).toBeGreaterThan(p.fund.creationOrder);
		expect(p.pending(queries(p, company.creationOrder))).toBe(true);

		p.pick('MEP Fund IV');
		expect(p.pending(queries(p, company.creationOrder))).toBe(false);
		expect(p.render(queries(p, company.creationOrder))).toContain("'MEP Fund IV'");
	});

	it('never wait on a later input, so two dropdowns filtering each other cannot both wait', () => {
		const p = page();
		expect(p.pending(queries(p, p.fund.creationOrder))).toBe(false);
	});

	it('never wait without an order (outside the browser, or no id)', () => {
		const p = page();
		expect(p.pending(queries(p, undefined))).toBe(false);
	});
});

describe('the pivot check', () => {
	it('holds while a `filters` input chooses, then runs filtered', () => {
		const p = page();
		const columns = [
			processColumnExpression({ value: 'region', type: 'dimension' }, p.env.dialect),
			processColumnExpression({ value: 'category', type: 'pivot' }, p.env.dialect),
			processColumnExpression({ value: 'sum(amount)', type: 'measure' }, p.env.dialect)
		];
		const config: SQLQueryConfig = {
			tableExpressionName: 'csql.sales',
			columns,
			filterIds: ['fund']
		};
		const deps: QueryDependencies = {
			connection: {
				id: 'default',
				type: 'managed',
				dialect: p.env.dialect,
				query: vi.fn() as QueryDependencies['connection']['query']
			},
			filterContexts: [p.filters],
			inlineQueries: p.inlineQueries,
			projectSettings: undefined,
			defaultRefreshInterval: undefined,
			isQueryEngineV3: () => false
		};
		let query!: Query;
		const cleanup = $effect.root(() => {
			query = new Query(() => config, deps);
		});
		flushSync();

		expect(query.pivotCheckQuery).toBeUndefined();
		expect(query.dataQuery).toBeUndefined();
		p.pick('MEP Fund IV');
		expect(query.pivotCheckQuery).toContain("'MEP Fund IV'");
		cleanup();
	});
});
