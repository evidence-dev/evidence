import { describe, it, expect } from 'vitest';
import { getMinMax } from './getMinMax';
import { getStackedYMinMax } from './getStackedYMinMax';

describe('getMinMax', () => {
	it('returns the smallest and largest value in the column', () => {
		const data = [{ arr: 120 }, { arr: -40 }, { arr: 75 }];
		expect(getMinMax(data, 'arr')).toEqual({ min: -40, max: 120 });
	});

	it('skips null and undefined values instead of reading them as zero', () => {
		const data = [{ arr: 120 }, { arr: null }, { arr: undefined }, { arr: 75 }];
		expect(getMinMax(data, 'arr')).toEqual({ min: 75, max: 120 });
	});

	it('reads numeric strings (DECIMAL / BIGINT results) as numbers', () => {
		const data = [{ arr: '1200.50' }, { arr: '-3' }, { arr: '45' }];
		expect(getMinMax(data, 'arr')).toEqual({ min: -3, max: 1200.5 });
	});

	it('skips values that are not numbers', () => {
		const data = [{ arr: 10 }, { arr: 'n/a' }, { arr: 20 }];
		expect(getMinMax(data, 'arr')).toEqual({ min: 10, max: 20 });
	});

	it('returns nulls when the column has no numeric values', () => {
		expect(getMinMax([], 'arr')).toEqual({ min: null, max: null });
		expect(getMinMax([{ arr: null }, { arr: 'n/a' }], 'arr')).toEqual({ min: null, max: null });
	});
});

describe('getStackedYMinMax', () => {
	it('uses the stack total at each x, not the single largest segment', () => {
		const data = [
			{ month: '2024-01', segment: 'smb', arr: 100 },
			{ month: '2024-01', segment: 'ent', arr: 300 },
			{ month: '2024-02', segment: 'smb', arr: 150 },
			{ month: '2024-02', segment: 'ent', arr: 50 }
		];
		expect(getStackedYMinMax(data, 'month', 'arr')).toEqual({ min: 200, max: 400 });
	});

	it('counts a missing segment as zero in its stack', () => {
		const data = [
			{ month: '2024-01', arr: 100 },
			{ month: '2024-01', arr: null },
			{ month: '2024-02', arr: undefined }
		];
		expect(getStackedYMinMax(data, 'month', 'arr')).toEqual({ min: 0, max: 100 });
	});

	it('reads numeric strings as numbers when summing a stack', () => {
		const data = [
			{ month: '2024-01', arr: '100' },
			{ month: '2024-01', arr: '25.5' }
		];
		expect(getStackedYMinMax(data, 'month', 'arr')).toEqual({ min: 125.5, max: 125.5 });
	});
});
