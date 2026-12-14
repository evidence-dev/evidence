// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import Fixture from '../input-defaults-url.fixture.svelte';
import { Filters } from '../../../Filters.svelte';
import { defaultDialect } from '../../../sql-dialect';
import type { FilterDeps } from '../../../Filter.svelte';
import type { UserComponentProps } from '../../types';
import { Query, type QueryDependencies } from '../../../Query.svelte';
import { InlineQueries } from '../../common/inline-queries';
import { processColumnExpression } from '../../common/sql-expression-utils';
import type { SQLQueryConfig } from '../../common/sql-options';
import Dropdown from './Dropdown.svelte';
import { DropdownFilter } from './DropdownFilter.svelte';
import type { schema } from './schema';

HTMLElement.prototype.scrollIntoView = vi.fn();
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
};

const pageFilters = vi.hoisted(() => ({ current: undefined as unknown }));
// The warehouse: fund options are slow (like a cold Snowflake), company options and dependents fast.
const warehouse = vi.hoisted(() => ({
	fundOptionsOutcome: 'rows' as 'rows' | 'empty' | 'error' | 'never',
	companies: {} as Record<string, string[]>,
	sent: [] as string[]
}));
const DEFAULT_COMPANIES = { 'MEP Fund IV': ['Acme'], 'MEP Fund V': ['Beta'] };

vi.mock('../../../page-filters-context', () => ({
	getPageFiltersContext: () => pageFilters.current
}));

const pageInlineQueries = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('../../common/inline-queries', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../common/inline-queries')>()),
	getInlineQueriesContext: () => pageInlineQueries.current
}));

vi.mock('../../../metadata/inline-query-metadata.svelte', () => ({
	getInlineQueryMetadataContext: () => ({
		getTable: () => undefined,
		loadAllDebounced: vi.fn()
	})
}));

vi.mock('../../../QueryService.context', async () => {
	const { defaultDialect } = await import('../../../sql-dialect');
	const columns = [{ name: 'value', type: 'String', jsType: 'string' }];
	const rows = (values: string[]) => ({
		rows: values.map((value) => ({ value })),
		columns,
		error: null
	});
	const query = vi.fn().mockImplementation(async (sql: string) => {
		warehouse.sent.push(sql);
		if (sql.includes('funds')) {
			if (warehouse.fundOptionsOutcome === 'never') return new Promise(() => {});
			await new Promise((resolve) => setTimeout(resolve, 1500));
			if (warehouse.fundOptionsOutcome === 'error') return { rows: [], columns, error: 'boom' };
			if (warehouse.fundOptionsOutcome === 'empty') return rows([]);
			return rows(['MEP Fund IV', 'MEP Fund V']);
		}
		if (sql.includes('companies')) {
			await new Promise((resolve) => setTimeout(resolve, 300));
			const fund = Object.keys(warehouse.companies).find((name) => sql.includes(`'${name}'`));
			if (fund) {
				const companies = warehouse.companies[fund];
				const picked = companies.filter((company) => sql.includes(`IN ('${company}')`));
				return rows(sql.includes(' IN (') ? picked : companies);
			}
			return rows(['Zed', 'Acme', 'Beta']);
		}
		return { rows: [{ irr: 0.12 }], columns, error: null };
	});
	const connection = {
		id: 'default',
		type: 'managed',
		dialect: defaultDialect,
		query,
		catalog: { getTable: () => undefined }
	};
	return {
		getQueryService: () => ({
			workspaceId: 'workspace',
			connectionType: 'managed',
			dialect: defaultDialect,
			query
		}),
		getDefaultConnection: () => connection
	};
});

const { getDefaultConnection } = await import('../../../QueryService.context');

let mounted: ReturnType<typeof mount>[] = [];
let targets: HTMLElement[] = [];
let cleanupRoot: (() => void) | undefined;

beforeEach(() => {
	vi.useFakeTimers();
	warehouse.fundOptionsOutcome = 'rows';
	warehouse.companies = { ...DEFAULT_COMPANIES };
	warehouse.sent = [];
});

afterEach(() => {
	cleanupRoot?.();
	for (const component of mounted) unmount(component);
	for (const target of targets) target.remove();
	mounted = [];
	targets = [];
	cleanupRoot = undefined;
	vi.useRealTimers();
});

async function advance(ms: number) {
	flushSync();
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
	await tick();
	flushSync();
}

type DropdownProps = UserComponentProps<typeof schema>;

const FUND: Partial<DropdownProps> = { id: 'fund', data: 'funds', value_column: 'fund' };
const COMPANY: Partial<DropdownProps> = {
	id: 'company',
	data: 'companies',
	value_column: 'company',
	filters: ['fund']
};

/**
 * A page like Hazlewood's: `select_first` dropdowns (created in order), an inline query reading
 * `{{fund}}`, and a chart filtered by `filters=[…]` on every dropdown.
 */
function setUpPage(opts: {
	hold: boolean;
	dropdowns?: Partial<DropdownProps>[];
	dependentsFirst?: boolean;
}) {
	const dropdowns = opts.dropdowns ?? [FUND];
	const filters = new Filters({
		url: undefined,
		updateUrl: undefined,
		projectSettings: undefined,
		dialect: () => defaultDialect,
		language: undefined,
		holdForInputDefaults: opts.hold
	} satisfies FilterDeps);
	pageFilters.current = filters;
	const allProps = dropdowns.map(
		(dropdown): DropdownProps => ({
			id: 'unset',
			search: false,
			filters: [],
			select_first: true,
			multiple: false,
			clear: false,
			...dropdown
		})
	);
	for (const props of allProps) {
		filters.create<'dropdown', DropdownProps, typeof DropdownFilter>(
			{ id: props.id, userComponentName: 'dropdown', attributes: props },
			DropdownFilter
		);
	}

	const inlineQueries = new InlineQueries({ filterContexts: [filters] });
	inlineQueries.set('fund_kpis', 'select irr from kpis where fund = {{fund}}');
	pageInlineQueries.current = inlineQueries;
	const queryDeps: QueryDependencies = {
		connection: getDefaultConnection() as QueryDependencies['connection'],
		filterContexts: [filters],
		inlineQueries,
		projectSettings: undefined,
		defaultRefreshInterval: undefined,
		isQueryEngineV3: () => false
	};
	const column = processColumnExpression({ value: 'irr' }, defaultDialect)!;
	const dependentConfigs: SQLQueryConfig[] = [
		{ tableExpressionName: 'fund_kpis', columns: [column] },
		{ tableExpressionName: 'kpis', columns: [column], filterIds: allProps.map((p) => p.id) }
	];

	const mountDropdowns = () => {
		for (const props of allProps) {
			const target = document.createElement('div');
			document.body.appendChild(target);
			targets.push(target);
			mounted.push(mount(Fixture, { target, props: { component: Dropdown, props } }));
		}
	};
	const dependents: Query[] = [];
	const createDependents = () => {
		cleanupRoot = $effect.root(() => {
			for (const config of dependentConfigs) dependents.push(new Query(() => config, queryDeps));
		});
	};

	if (opts.dependentsFirst) {
		createDependents();
		mountDropdowns();
	} else {
		mountDropdowns();
		createDependents();
	}
	return { filter: (id: string) => filters.get(id)!, dependents };
}

const dependentSql = () =>
	warehouse.sent.filter((sql) => !sql.includes('funds') && !sql.includes('companies'));

describe('dependents of a select_first dropdown', () => {
	it('without the hold, run with the input empty and then again (the bug)', async () => {
		setUpPage({ hold: false });
		await advance(5000);

		expect(dependentSql().some((sql) => sql.includes('fund = )'))).toBe(true);
		expect(dependentSql().filter((sql) => sql.includes("'MEP Fund IV'"))).toHaveLength(2);
		expect(dependentSql()).toHaveLength(4);
	});

	it.each([false, true])(
		'with the hold, wait in loading and run once with the default (dependents first: %s)',
		async (dependentsFirst) => {
			const { filter, dependents } = setUpPage({ hold: true, dependentsFirst });

			await advance(1000);
			expect(dependentSql()).toEqual([]);
			expect(dependents.every((query) => query.loading)).toBe(true);
			expect(filter('fund').awaitingDefault).toBe(true);

			await advance(4000);
			expect(filter('fund').value).toBe('MEP Fund IV');
			expect(filter('fund').awaitingDefault).toBe(false);
			expect(dependentSql()).toHaveLength(2);
			expect(dependentSql().every((sql) => sql.includes("'MEP Fund IV'"))).toBe(true);
			expect(dependents.every((query) => !query.loading)).toBe(true);
		}
	);

	it.each(['empty', 'error'] as const)(
		'release as soon as the options query comes back %s',
		async (outcome) => {
			warehouse.fundOptionsOutcome = outcome;
			const { filter } = setUpPage({ hold: true });

			await advance(1000);
			expect(dependentSql()).toEqual([]);

			// Past the options query's own 1.5s: the hold ends with it, not with the safety net.
			await advance(1500);
			expect(filter('fund').awaitingDefault).toBe(false);
			expect(dependentSql()).toHaveLength(2);
		}
	);

	it('release after 30s when the options query never settles', async () => {
		warehouse.fundOptionsOutcome = 'never';
		const { filter } = setUpPage({ hold: true });

		await advance(29_000);
		expect(dependentSql()).toEqual([]);

		await advance(2_000);
		expect(filter('fund').awaitingDefault).toBe(false);
		expect(dependentSql()).toHaveLength(2);
	});

	it('release when the dropdown unmounts', async () => {
		warehouse.fundOptionsOutcome = 'never';
		const { filter } = setUpPage({ hold: true });

		await advance(1000);
		expect(filter('fund').awaitingDefault).toBe(true);

		unmount(mounted.pop()!);
		await advance(1000);
		expect(filter('fund').awaitingDefault).toBe(false);
		expect(dependentSql()).toHaveLength(2);
	});
});

describe('a select_first dropdown filtered by another', () => {
	it('loads its options once the earlier dropdown picks, and dependents run once with both', async () => {
		const { filter } = setUpPage({ hold: true, dropdowns: [FUND, COMPANY] });

		await advance(1000);
		expect(dependentSql()).toEqual([]);
		expect(warehouse.sent.filter((sql) => sql.includes('companies'))).toEqual([]);

		await advance(5000);
		expect(filter('fund').value).toBe('MEP Fund IV');
		expect(filter('company').value).toBe('Acme');
		const companyOptions = warehouse.sent.filter((sql) => sql.includes('companies'));
		expect(companyOptions.every((sql) => sql.includes("'MEP Fund IV'"))).toBe(true);
		expect(dependentSql()).toHaveLength(2);
		expect(dependentSql()[1]).toContain("'Acme'");
	});

	it('settles without a cycle when two dropdowns filter each other', async () => {
		const { filter, dependents } = setUpPage({
			hold: true,
			dropdowns: [
				{ ...FUND, filters: ['company'] },
				{ ...COMPANY, filters: ['fund'] }
			]
		});

		await advance(10_000);
		expect(filter('fund').value).toBe('MEP Fund IV');
		expect(filter('company').value).toBeTruthy();
		expect(dependents.every((query) => !query.loading && !query.error)).toBe(true);
	});
});

describe('changing the earlier dropdown after load', () => {
	async function changeFund(hold: boolean, company: Partial<DropdownProps> = COMPANY) {
		const page = setUpPage({ hold, dropdowns: [FUND, company] });
		await advance(6000);
		expect(page.filter('company').value).toBe('Acme');
		const before = dependentSql().length;
		page.filter('fund').value = 'MEP Fund V';
		flushSync();
		return { ...page, sentSinceChange: () => dependentSql().slice(before) };
	}
	const withNewFundAndOldCompany = (sql: string) =>
		sql.includes("'MEP Fund V'") && sql.includes("'Acme'");

	it('without the hold, dependents run with the new fund and the old company first (the bug)', async () => {
		const { sentSinceChange } = await changeFund(false);
		await advance(5000);
		expect(sentSinceChange().some(withNewFundAndOldCompany)).toBe(true);
	});

	it.each([
		['filters=', COMPANY],
		['where=', { ...COMPANY, filters: [], where: 'fund = {{fund}}' }]
	])(
		'with the hold, dependents wait for the company (linked by %s) to re-choose and run once with it',
		async (_link, company) => {
			const { filter, sentSinceChange } = await changeFund(true, company);
			expect(filter('company').awaitingDefault).toBe(true);

			await advance(5000);
			expect(filter('company').value).toBe('Beta');
			expect(filter('company').awaitingDefault).toBe(false);
			expect(sentSinceChange().some(withNewFundAndOldCompany)).toBe(false);
			expect(sentSinceChange()).toHaveLength(2);
			expect(sentSinceChange()[1]).toContain("'Beta'");
		}
	);

	it('keeps a company that is still valid, and dependents run once with it', async () => {
		warehouse.companies['MEP Fund V'] = ['Beta', 'Acme'];
		const { filter, sentSinceChange } = await changeFund(true);
		expect(filter('company').awaitingDefault).toBe(true);

		await advance(5000);
		expect(filter('company').value).toBe('Acme');
		expect(filter('company').awaitingDefault).toBe(false);
		expect(sentSinceChange()).toHaveLength(2);
		expect(sentSinceChange()[1]).toContain("'MEP Fund V'");
		expect(sentSinceChange()[1]).toContain("'Acme'");
	});

	it('does not hold when the user picks a company from the list', async () => {
		warehouse.companies['MEP Fund IV'] = ['Acme', 'Apex'];
		const { filter } = setUpPage({ hold: true, dropdowns: [FUND, COMPANY] });
		await advance(6000);
		const before = dependentSql().length;

		filter('company').value = 'Apex';
		flushSync();
		expect(filter('company').awaitingDefault).toBe(false);

		await advance(2000);
		expect(dependentSql().slice(before)).toHaveLength(1);
		expect(dependentSql().at(-1)).toContain("'Apex'");
	});
});
