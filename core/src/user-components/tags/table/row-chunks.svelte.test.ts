// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { RowChunks } from './row-chunks.svelte';

const SIZE = 500;
const TOTAL = 5000;
const chunk = (offset: number, version = 1) =>
	Array.from({ length: Math.min(SIZE, TOTAL - offset) }, (_, i) => `v${version} row ${offset + i}`);

let cleanup: (() => void) | undefined;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	cleanup?.();
	vi.useRealTimers();
});

async function settle() {
	await vi.advanceTimersByTimeAsync(100);
	flushSync();
}

function setup() {
	const state = $state({ version: 1, identity: 'select 1', ready: true });
	const firstRows = $derived(chunk(0, state.version));
	const fetch = vi.fn(async (offset: number, _options: { signal: AbortSignal; noCache: boolean }) =>
		chunk(offset, state.version)
	);
	let chunks!: RowChunks<string>;
	cleanup = $effect.root(() => {
		chunks = new RowChunks<string>({
			firstRows: () => firstRows,
			identity: () => state.identity,
			ready: () => state.ready,
			chunkSize: SIZE,
			fetch
		});
	});
	flushSync();
	const offsets = () => fetch.mock.calls.map(([offset]) => offset);
	const rowAt = (index: number) => {
		const position = chunks.positionOf(index);
		return position === undefined ? undefined : chunks.rows[position];
	};
	return { chunks, state, fetch, offsets, rowAt };
}

describe('RowChunks', () => {
	it('starts with the rows the table already has', () => {
		const { chunks, fetch, rowAt } = setup();
		expect(chunks.rows).toHaveLength(SIZE);
		expect(rowAt(499)).toBe('v1 row 499');
		expect(rowAt(500)).toBeUndefined();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('loads the next rows before they are scrolled to', async () => {
		const { chunks, offsets, rowAt } = setup();
		chunks.want(0, 40, TOTAL);
		await settle();
		expect(offsets()).toEqual([]);
		chunks.want(380, 420, TOTAL);
		await settle();
		expect(offsets()).toEqual([500]);
		expect(rowAt(500)).toBe('v1 row 500');
	});

	it('loads only the end when the scrollbar is dragged there', async () => {
		const { chunks, offsets, rowAt } = setup();
		for (let first = 0; first <= 4960; first += 80) chunks.want(first, first + 39, TOTAL);
		await settle();
		expect(offsets()).toEqual([4500]);
		expect(rowAt(4999)).toBe('v1 row 4999');
		expect(rowAt(2500)).toBeUndefined();
		// Rows in between are missing, so an export must stop at the first gap
		expect(chunks.unbrokenCount).toBe(SIZE);
	});

	it('does not load rows twice', async () => {
		const { chunks, offsets } = setup();
		for (let i = 0; i < 3; i++) {
			chunks.want(700, 740, TOTAL);
			await settle();
		}
		expect(offsets()).toEqual([500]);
		expect(chunks.unbrokenCount).toBe(2 * SIZE);
	});

	it('cancels requests for rows that are no longer wanted', async () => {
		const { chunks, fetch } = setup();
		fetch.mockImplementation(() => new Promise(() => {}));
		chunks.want(1200, 1240, TOTAL);
		await settle();
		expect(chunks.loading).toBe(true);
		chunks.want(3200, 3240, TOTAL);
		await settle();
		expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
		expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
	});

	it('says when loading fails, and loads the rows on retry', async () => {
		const { chunks, fetch, rowAt } = setup();
		fetch.mockRejectedValueOnce(new Error('connection lost'));
		chunks.want(1200, 1240, TOTAL);
		await settle();
		expect(chunks.failed).toBe(true);
		expect(chunks.loading).toBe(false);
		expect(rowAt(1200)).toBeUndefined();

		chunks.retry();
		await settle();
		expect(chunks.failed).toBe(false);
		expect(rowAt(1200)).toBe('v1 row 1200');
	});

	it('shows the old rows during a refresh until the new ones arrive', async () => {
		const { chunks, state, rowAt } = setup();
		chunks.want(1200, 1240, TOTAL);
		await settle();
		state.version = 2;
		flushSync();
		expect(rowAt(0)).toBe('v2 row 0');
		expect(rowAt(1200)).toBe('v1 row 1200');
		await settle();
		expect(rowAt(1200)).toBe('v2 row 1200');
	});

	it('asks for fresh rows after a refresh, not cached ones', async () => {
		const { chunks, state, fetch } = setup();
		const noCache = () => fetch.mock.calls.at(-1)![1].noCache;
		chunks.want(1200, 1240, TOTAL);
		await settle();
		expect(noCache()).toBe(false);
		state.version = 2;
		flushSync();
		await settle();
		expect(noCache()).toBe(true);
		// Also rows that were never loaded: an earlier visit may have cached them
		chunks.want(3200, 3240, TOTAL);
		await settle();
		expect(noCache()).toBe(true);
		state.identity = 'select 2';
		flushSync();
		chunks.want(1200, 1240, TOTAL);
		await settle();
		expect(noCache()).toBe(false);
	});

	it('waits for the first rows of new filters, so old and new rows never mix', async () => {
		const { chunks, state, fetch } = setup();
		chunks.want(1200, 1240, TOTAL);
		state.ready = false;
		await settle();
		chunks.want(3200, 3240, TOTAL);
		await settle();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('drops the rows when filters, search or order change', async () => {
		const { chunks, state, rowAt } = setup();
		chunks.want(1200, 1240, TOTAL);
		await settle();
		state.identity = 'select 2';
		flushSync();
		expect(rowAt(1200)).toBeUndefined();
		expect(chunks.rows).toHaveLength(SIZE);
	});
});
