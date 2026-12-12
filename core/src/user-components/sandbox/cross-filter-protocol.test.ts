import { describe, expect, it } from 'vitest';
import {
	validateCrossFilterClearMessage,
	validateCrossFilterRangeMessage,
	validateCrossFilterSelectMessage
} from './cross-filter-protocol';

describe('validateCrossFilterSelectMessage', () => {
	it('keeps scalar and date values and defaults multi to false', () => {
		const when = new Date('2024-01-01T00:00:00Z');
		expect(
			validateCrossFilterSelectMessage({
				type: 'cross-filter-select',
				values: { state: 'MD', n: 1, ok: true, none: null, when }
			})
		).toEqual({
			type: 'cross-filter-select',
			values: { state: 'MD', n: 1, ok: true, none: null, when },
			multi: false
		});
	});

	it('rejects the whole message when any value is not a scalar', () => {
		expect(
			validateCrossFilterSelectMessage({
				type: 'cross-filter-select',
				values: { state: 'MD', geometry: { type: 'Point' } },
				multi: true
			})
		).toBeNull();
	});

	it('rejects empty values, wrong types and non-objects', () => {
		expect(
			validateCrossFilterSelectMessage({ type: 'cross-filter-select', values: {} })
		).toBeNull();
		expect(
			validateCrossFilterSelectMessage({ type: 'cross-filter-select', values: [1] })
		).toBeNull();
		expect(validateCrossFilterSelectMessage({ type: 'cross-filter-clear' })).toBeNull();
		expect(validateCrossFilterSelectMessage('cross-filter-select')).toBeNull();
	});

	it('only treats a literal true as multi', () => {
		const message = { type: 'cross-filter-select', values: { a: 1 }, multi: 'yes' };
		expect(validateCrossFilterSelectMessage(message)?.multi).toBe(false);
	});
});

describe('validateCrossFilterRangeMessage', () => {
	it('accepts a scalar span and defaults exclusiveEnd to false', () => {
		expect(
			validateCrossFilterRangeMessage({
				type: 'cross-filter-range',
				column: 'day',
				from: '2024-01-01',
				to: '2024-02-01'
			})
		).toEqual({
			type: 'cross-filter-range',
			column: 'day',
			from: '2024-01-01',
			to: '2024-02-01',
			exclusiveEnd: false
		});
	});

	it('rejects a missing column, null bounds and object bounds', () => {
		expect(
			validateCrossFilterRangeMessage({ type: 'cross-filter-range', column: '', from: 1, to: 2 })
		).toBeNull();
		expect(
			validateCrossFilterRangeMessage({
				type: 'cross-filter-range',
				column: 'n',
				from: null,
				to: 2
			})
		).toBeNull();
		expect(
			validateCrossFilterRangeMessage({ type: 'cross-filter-range', column: 'n', from: 1, to: {} })
		).toBeNull();
	});
});

describe('validateCrossFilterClearMessage', () => {
	it('strips any extra fields', () => {
		expect(validateCrossFilterClearMessage({ type: 'cross-filter-clear', extra: 1 })).toEqual({
			type: 'cross-filter-clear'
		});
		expect(validateCrossFilterClearMessage({ type: 'cross-filter-select' })).toBeNull();
	});
});
