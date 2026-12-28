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
	const state = $state<{
		version: number;
		identity: string;
		ready: boolean;
		count: number | undefined;
	}>({ version: 1, identity: 'select 1', ready: true, count: TOTAL });
	const firstRows = $derived(chunk(0, state.version));
	const fetch = vi.fn(async (offset: number, _options: { signal: AbortSignal; noCache: boolean }) =>
		chunk(offset, state.version)
	);
	let chunks!: RowChunks<string>;
	cleanup = $effect.root(() => {
		chunks = new RowChunks<string>({
			firstRows: () => firstRows,
			count: () => state.count,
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
		chunks.want(0, 40);
		await settle();
		expect(offsets()).toEqual([]);
		chunks.want(380, 420);
		await settle();
		expect(offsets()).toEqual([500]);
		expect(rowAt(500)).toBe('v1 row 500');
	});

	it('loads only the end when the scrollbar is dragged there', async () => {
		const { chunks, offsets, rowAt } = setup();
		for (let first = 0; first <= 4960; first += 80) chunks.want(first, first + 39);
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
			chunks.want(700, 740);
			await settle();
		}
		expect(offsets()).toEqual([500]);
		expect(chunks.unbrokenCount).toBe(2 * SIZE);
	});

	it('cancels requests for rows that are no longer wanted', async () => {
		const { chunks, fetch } = setup();
		fetch.mockImplementation(() => new Promise(() => {}));
		chunks.want(1200, 1240);
		await settle();
		expect(chunks.loading).toBe(true);
		chunks.want(3200, 3240);
		await settle();
		expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
		expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
	});

	it('ignores rows that arrive after the filters have changed', async () => {
		const { chunks, state, fetch, rowAt } = setup();
		let arrive!: (rows: string[]) => void;
		fetch.mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
		chunks.want(1200, 1240);
		await settle();
		state.identity = 'select 2';
		flushSync();
		arrive(chunk(1000));
		await settle();
		expect(rowAt(1200)).toBeUndefined();
	});

	it('says when loading fails, and loads the rows on retry', async () => {
		const { chunks, fetch, rowAt } = setup();
		fetch.mockRejectedValueOnce(new Error('connection lost'));
		chunks.want(1200, 1240);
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
		chunks.want(1200, 1240);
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
		chunks.want(1200, 1240);
		await settle();
		expect(noCache()).toBe(false);
		state.version = 2;
		flushSync();
		await settle();
		expect(noCache()).toBe(true);
		// Also rows that were never loaded: an earlier visit may have cached them
		chunks.want(3200, 3240);
		await settle();
		expect(noCache()).toBe(true);
		state.identity = 'select 2';
		flushSync();
		chunks.want(1200, 1240);
		await settle();
		expect(noCache()).toBe(false);
	});

	it('waits for the first rows of new filters, so old and new rows never mix', async () => {
		const { chunks, state, fetch } = setup();
		chunks.want(1200, 1240);
		state.ready = false;
		await settle();
		chunks.want(3200, 3240);
		await settle();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('loads the rows wanted in the meantime once the first rows are there', async () => {
		const { chunks, state, offsets } = setup();
		state.ready = false;
		flushSync();
		chunks.want(1200, 1240);
		await settle();
		expect(offsets()).toEqual([]);
		state.ready = true;
		await settle();
		expect(offsets()).toEqual([1000]);
	});

	it('ends where the rows do, whatever the count says', async () => {
		const { chunks, state } = setup();
		state.count = TOTAL + 300;
		flushSync();
		expect(chunks.reach).toBe(TOTAL + 300);
		chunks.want(5200, 5299);
		await settle();
		expect(chunks.reach).toBe(TOTAL);
		expect(chunks.total).toBe(TOTAL);
	});

	it('never ends before the rows it has', () => {
		const { chunks, state } = setup();
		state.count = 3;
		flushSync();
		expect(chunks.total).toBe(SIZE);
	});

	it('keeps loading without a count, until the rows end', async () => {
		const { chunks, state } = setup();
		state.count = undefined;
		flushSync();
		expect(chunks.total).toBeUndefined();
		for (let reach = 2 * SIZE; reach <= TOTAL; reach += SIZE) {
			expect(chunks.reach).toBe(reach);
			chunks.want(reach - 40, reach - 1);
			await settle();
		}
		// Every chunk was full, so only an empty one tells that there are no more
		chunks.want(TOTAL, TOTAL + 40);
		await settle();
		expect(chunks.reach).toBe(TOTAL);
		expect(chunks.total).toBe(TOTAL);
	});

	it('leaves rows from before a refresh out of an export', async () => {
		const { chunks, state } = setup();
		chunks.want(700, 740);
		await settle();
		chunks.want(1200, 1240);
		await settle();
		expect(chunks.unbrokenCount).toBe(3 * SIZE);
		state.version = 2;
		flushSync();
		expect(chunks.unbrokenCount).toBe(SIZE);
	});

	it('drops the rows when filters, search or order change', async () => {
		const { chunks, state, rowAt } = setup();
		chunks.want(1200, 1240);
		await settle();
		state.identity = 'select 2';
		flushSync();
		expect(rowAt(1200)).toBeUndefined();
		expect(chunks.rows).toHaveLength(SIZE);
	});
});
