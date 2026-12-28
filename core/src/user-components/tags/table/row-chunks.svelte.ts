import { untrack } from 'svelte';
import { logger } from '../../../shims/logger';

/** Rows asked for beyond each edge of the drawn ones, so they arrive before they're scrolled to. */
const LOOK_AHEAD_ROWS = 100;
/** Dragging the scrollbar passes over rows nobody stops at: wait until the view settles. */
const SETTLE_MS = 80;

type RowChunksSource<Row> = {
	/** The first chunk, which the table's own query fetches. */
	firstRows: () => readonly Row[] | undefined;
	/** How many rows there are in all, or undefined while that isn't known. */
	count: () => number | undefined;
	/** Changes when the rows are different ones: new filters, search, or order. */
	identity: () => string | undefined;
	/** Whether the first rows match the current filters and order, so later ones will fit them. */
	ready: () => boolean;
	chunkSize: number;
	/** `noCache` after a refresh, which cached rows would undo. */
	fetch: (offset: number, options: { signal: AbortSignal; noCache: boolean }) => Promise<Row[]>;
};

type Chunk<Row> = {
	rows: readonly Row[];
	/** Loaded before the latest refresh: shown until its replacement arrives. */
	outdated: boolean;
};

/**
 * The loaded rows of a table that is too large to load whole.
 *
 * Any part can be loaded first, so dragging the scrollbar to the end fetches the end and nothing
 * in between.
 */
export class RowChunks<Row> {
	readonly #source: RowChunksSource<Row>;
	#loaded: ReadonlyMap<number, Chunk<Row>> = $state.raw(new Map());
	readonly #inFlight = new Map<number, AbortController>();
	#timer: ReturnType<typeof setTimeout> | undefined;
	#loadedFor: string | undefined;
	#wanted: { first: number; last: number } | undefined;
	#refreshed = false;

	loading = $state(false);
	failed = $state(false);

	constructor(source: RowChunksSource<Row>) {
		this.#source = source;
		$effect(() => {
			void source.firstRows();
			const identity = source.identity();
			untrack(() => {
				if (identity === this.#loadedFor) this.#refresh();
				else this.#clear();
			});
			this.#loadedFor = identity;
			return () => this.#stop();
		});
		$effect(() => {
			// Rows wanted in the meantime were not asked for
			if (source.ready()) untrack(() => this.#load());
		});
	}

	/** In table order. `start` is the table row a chunk begins at, `position` its place in `rows`. */
	readonly #chunks: (Chunk<Row> & { start: number; position: number })[] = $derived.by(() => {
		const first = { rows: this.#source.firstRows() ?? [], outdated: false };
		let position = 0;
		return [...new Map(this.#loaded).set(0, first)]
			.sort(([a], [b]) => a - b)
			.map(([index, chunk]) => {
				const start = index * this.#source.chunkSize;
				const placed = { ...chunk, start, position };
				position += chunk.rows.length;
				return placed;
			});
	});

	/** Every loaded row in table order, with unloaded stretches left out. */
	readonly rows: Row[] = $derived(this.#chunks.flatMap(({ rows }) => rows));

	/** Loaded rows without a gap from the start: what can be exported without silently skipping any. */
	readonly unbrokenCount: number = $derived.by(() => {
		let count = 0;
		for (const { start, rows, outdated } of this.#chunks) {
			if (start !== count || outdated) break;
			count += rows.length;
		}
		return count;
	});

	/** Where the table ends, once a chunk came back with fewer rows than asked for. */
	readonly #end: number | undefined = $derived.by(() => {
		if (!this.#source.firstRows()) return undefined;
		const last = this.#chunks.find(
			({ rows, outdated }) => !outdated && rows.length < this.#source.chunkSize
		);
		return last && last.start + last.rows.length;
	});

	readonly #loadedUpTo: number = $derived.by(() => {
		const current = this.#chunks.filter(({ outdated }) => !outdated);
		return Math.max(...current.map(({ start, rows }) => start + rows.length));
	});

	/** Rows in the table, loaded or not. Undefined while that isn't known. */
	readonly total: number | undefined = $derived.by(() => {
		const count = this.#source.count();
		return this.#end ?? (count === undefined ? undefined : Math.max(count, this.#loadedUpTo));
	});

	/** Rows that can be scrolled to. While the total isn't known, there may always be another chunk. */
	readonly reach: number = $derived.by(
		() => this.total ?? this.#loadedUpTo + this.#source.chunkSize
	);

	/** Where a table row is in `rows`, or undefined while it isn't loaded. */
	positionOf(rowIndex: number): number | undefined {
		const chunk = this.#chunks.find(
			({ start, rows }) => rowIndex >= start && rowIndex < start + rows.length
		);
		return chunk && chunk.position + rowIndex - chunk.start;
	}

	/** Load what's missing around the drawn rows, once scrolling settles. */
	want(first: number, last: number): void {
		this.#wanted = {
			first: Math.max(0, first - LOOK_AHEAD_ROWS),
			last: Math.min(this.reach - 1, last + LOOK_AHEAD_ROWS)
		};
		clearTimeout(this.#timer);
		if (this.#source.ready()) this.#timer = setTimeout(() => this.#load(), SETTLE_MS);
	}

	retry(): void {
		this.failed = false;
		this.#load();
	}

	#load(): void {
		if (!this.#wanted || this.failed || !this.#source.ready()) return;
		const { chunkSize } = this.#source;
		const first = Math.floor(this.#wanted.first / chunkSize);
		const last = Math.floor(this.#wanted.last / chunkSize);
		for (const [index, controller] of this.#inFlight) {
			if (index >= first && index <= last) continue;
			controller.abort();
			this.#inFlight.delete(index);
		}
		for (let index = Math.max(1, first); index <= last; index++) {
			const chunk = this.#loaded.get(index);
			const isCurrent = chunk && !chunk.outdated;
			if (!isCurrent && !this.#inFlight.has(index)) void this.#fetch(index);
		}
		this.loading = this.#inFlight.size > 0;
	}

	async #fetch(index: number): Promise<void> {
		const controller = new AbortController();
		this.#inFlight.set(index, controller);
		try {
			const rows = await this.#source.fetch(index * this.#source.chunkSize, {
				signal: controller.signal,
				noCache: this.#refreshed
			});
			if (controller.signal.aborted) return;
			this.#loaded = new Map(this.#loaded).set(index, { rows, outdated: false });
		} catch (error) {
			if (controller.signal.aborted) return;
			logger.error(error, 'Failed to load more table rows');
			this.failed = true;
		}
		this.#inFlight.delete(index);
		this.loading = this.#inFlight.size > 0;
	}

	#clear(): void {
		if (this.#loaded.size > 0) this.#loaded = new Map();
		this.#wanted = undefined;
		this.#refreshed = false;
		this.failed = false;
	}

	/** Same rows, fetched again: the first chunk was replaced, so the later ones are out of date. */
	#refresh(): void {
		if (this.#loaded.size > 0) {
			this.#loaded = new Map(
				[...this.#loaded].map(([index, { rows }]) => [index, { rows, outdated: true }])
			);
		}
		this.#refreshed = true;
		this.failed = false;
		this.#load();
	}

	#stop(): void {
		clearTimeout(this.#timer);
		for (const controller of this.#inFlight.values()) controller.abort();
		this.#inFlight.clear();
		this.loading = false;
	}
}
