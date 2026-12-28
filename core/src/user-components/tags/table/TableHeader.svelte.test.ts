// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import TableHeader from './TableHeader.svelte';
import type { HeaderCell } from '../../common/pivot-utils';

let mounted: ReturnType<typeof mount> | undefined;
afterEach(() => {
	if (mounted) unmount(mounted);
	mounted = undefined;
	document.body.innerHTML = '';
});

const cell = (label: string, startIndex: number, colspan = 1): HeaderCell => ({
	label,
	startIndex,
	colspan,
	isDimension: startIndex === 0,
	align: 'left'
});

/** Category | 2024: Sales, Orders | 2025: Sales, Orders */
function render(freeze_columns: number) {
	const columns = ['category', 'sales24', 'orders24', 'sales25', 'orders25'];
	const target = document.body.appendChild(document.createElement('table'));
	mounted = mount(TableHeader, {
		target,
		props: {
			headerLevels: [
				[cell('', 0), cell('2024', 1, 2), cell('2025', 3, 2)],
				columns.map((column, index) => cell(column, index))
			],
			columnMeta: [],
			columns,
			config: {
				dimensions: ['category'],
				pivots: ['year'],
				measures: ['sales', 'orders'],
				measuresFirst: false,
				subtotals: false
			},
			measures_first: false,
			wrap_titles: true,
			format_titles: false,
			shouldHideLinkColumn: false,
			currentSort: null,
			onHeaderClick: () => undefined,
			freeze_columns,
			frozenColumnOffsets: [0, 80, 150]
		}
	});
	flushSync();
	return [...target.querySelectorAll('tr')].map((row) =>
		[...row.querySelectorAll('th')].map((th) => ({
			label: th.textContent?.trim(),
			colspan: th.colSpan,
			left: th.style.left || undefined
		}))
	);
}

describe('TableHeader with frozen columns', () => {
	it('freezes every level, so group labels disappear behind frozen columns', () => {
		const [groups, columns] = render(1);
		expect(groups).toEqual([
			{ label: '', colspan: 1, left: '0px' },
			{ label: '2024', colspan: 2, left: undefined },
			{ label: '2025', colspan: 2, left: undefined }
		]);
		expect(columns.map(({ left }) => left)).toEqual(['0px', ...Array(4).fill(undefined)]);
	});

	it('keeps the label of a group with its frozen columns when the freeze cuts it in two', () => {
		const [groups, columns] = render(2);
		expect(groups).toEqual([
			{ label: '', colspan: 1, left: '0px' },
			{ label: '2024', colspan: 1, left: '80px' },
			{ label: '', colspan: 1, left: undefined },
			{ label: '2025', colspan: 2, left: undefined }
		]);
		expect(columns).toHaveLength(5);
	});

	it('leaves group labels whole without frozen columns', () => {
		const [groups] = render(0);
		expect(groups.map(({ colspan }) => colspan)).toEqual([1, 2, 2]);
		expect(groups.every(({ left }) => left === undefined)).toBe(true);
	});
});
