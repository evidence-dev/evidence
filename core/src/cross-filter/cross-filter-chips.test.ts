import { describe, expect, it } from 'vitest';
import { Filters } from '../Filters.svelte';
import { ClickHouseDialect } from '../sql-dialect';
import { CrossFilter, crossFilterIdForGroup } from './CrossFilter.svelte';
import { activeCrossFilters, appliedCrossFilterChips, describeChip } from './cross-filter-chips';

const clickhouse = new ClickHouseDialect();

function pageWithGroups(...groups: (string | undefined)[]) {
	const filters = new Filters({
		url: undefined,
		updateUrl: undefined,
		projectSettings: {} as never,
		language: undefined,
		dialect: () => clickhouse
	});
	const created = groups.map((group) =>
		filters.create(
			{ id: crossFilterIdForGroup(group), userComponentName: 'cross_filter', attributes: {} },
			CrossFilter
		)
	);
	return { filters, created };
}

const region = [{ name: 'region', raw: true }];

describe('cross-filter chips', () => {
	it('lists only the groups that have a selection', () => {
		const { filters, created } = pageWithGroups(undefined, 'sales');
		const [page, sales] = created;
		expect(activeCrossFilters(undefined)).toEqual([]);
		expect(activeCrossFilters(filters)).toEqual([]);

		sales.toggleTuple('orders', region, ['West'], { multi: false });
		expect(activeCrossFilters(filters)).toEqual([sales]);

		page.toggleTuple('orders', region, ['East'], { multi: false });
		expect(activeCrossFilters(filters)).toEqual([page, sales]);
	});

	it('shows a chip per selection a component here applies, labelled with its group', async () => {
		const { filters, created } = pageWithGroups('sales');
		const [sales] = created;
		sales.toggleTuple('orders', region, ['West'], { multi: false });
		sales.toggleTuple(undefined, [{ name: 'stale' }], ['x'], { multi: false });

		// Until any component has asked, every selection is listed.
		expect(appliedCrossFilterChips(activeCrossFilters(filters))).toHaveLength(2);

		sales.predicateSqlFor({ data: 'orders', tableColumns: ['region'], key: {} }, clickhouse);
		await Promise.resolve();
		const chips = appliedCrossFilterChips(activeCrossFilters(filters));
		expect(chips).toHaveLength(1);
		expect(chips[0]).toMatchObject({ filter: sales, group: 'sales' });
		expect(describeChip(chips[0])).toBe('Sales › Region: West');
	});

	it('describes a default-group chip without a group label', () => {
		const { filters, created } = pageWithGroups(undefined);
		created[0].toggleTuple('orders', region, ['West'], { multi: false });
		created[0].toggleTuple('orders', region, ['East'], { multi: true });
		const [chip] = appliedCrossFilterChips(activeCrossFilters(filters));
		expect(chip.group).toBeUndefined();
		expect(describeChip(chip)).toBe('Region: West, East');
	});
});
