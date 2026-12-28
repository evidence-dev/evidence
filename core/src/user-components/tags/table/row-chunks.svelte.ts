import { untrack } from 'svelte';

/** Rows asked for beyond each edge of the drawn ones, so they arrive before they're scrolled to. */
const LOOK_AHEAD_ROWS = 100;
/** Dragging the scrollbar passes over rows nobody stops at: wait until the view settles. */
const SETTLE_MS = 80;

type RowChunksSource<Row> = {
	/** The first chunk, which the table's own query fetches. */
	firstRows: () => readonly Row[] | undefined;
	/** Changes when the rows are different ones: new filters, search, or order. */
	identity: () => string | undefined;
	/** Whether the first rows match the current filters and order, so later ones will fit them. */
	ready: () => boolean;
	chunkSize: number;
	/** `noCache` after a refresh, which cached rows would undo. */
	fetch: (offset: number, options: { signal: AbortSignal; noCache: boolean }) => Promise<Row[]>;
};

/**
 * The loaded rows of a table that is too large to load whole.
 *
 * Any part can be loaded first, so dragging the scrollbar to the end fetches the end and nothing
 * in between.
 */
export class RowChunks<Row> {
	readonly #source: RowChunksSource<Row>;
	#loaded: ReadonlyMap<number, readonly Row[]> = $state.raw(new Map());
	/** Chunks loaded before the latest refresh: shown until their replacement arrives. */
	readonly #stale = new Set<number>();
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
	}

	readonly #chunks: {
		index: number;
		rows: readonly Row[];
		position: number;
	}[] = $derived.by(() => {
		const all = new Map(this.#loaded).set(0, this.#source.firstRows() ?? []);
		let position = 0;
		return [...all]
			.sort(([a], [b]) => a - b)
			.map(([index, rows]) => {
				const chunk = { index, rows, position };
				position += rows.length;
				return chunk;
			});
	});

	/** Every loaded row in table order, with unloaded stretches left out. */
	readonly rows: Row[] = $derived(this.#chunks.flatMap(({ rows }) => rows));

	/** Loaded rows without a gap from the start: what can be exported without silently skipping any. */
	readonly unbrokenCount: number = $derived.by(() => {
		let count = 0;
		for (const { index, rows } of this.#chunks) {
			if (index * this.#source.chunkSize !== count) break;
			count += rows.length;
		}
		return count;
	});

	/** Where a table row is in `rows`, or undefined while it isn't loaded. */
	positionOf(rowIndex: number): number | undefined {
		const { chunkSize } = this.#source;
		const chunkIndex = Math.floor(rowIndex / chunkSize);
		const chunk = this.#chunks.find(({ index }) => index === chunkIndex);
		const within = rowIndex - chunkIndex * chunkSize;
		return chunk && within < chunk.rows.length ? chunk.position + within : undefined;
	}

	/** Load what's missing around the drawn rows, once scrolling settles. */
	want(first: number, last: number, total: number): void {
		this.#wanted = {
			first: Math.max(0, first - LOOK_AHEAD_ROWS),
			last: Math.min(total - 1, last + LOOK_AHEAD_ROWS)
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
			const current = this.#loaded.has(index) && !this.#stale.has(index);
			if (!current && !this.#inFlight.has(index)) void this.#fetch(index);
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
			this.#loaded = new Map(this.#loaded).set(index, rows);
			this.#stale.delete(index);
		} catch {
			if (controller.signal.aborted) return;
			this.failed = true;
		}
		this.#inFlight.delete(index);
		this.loading = this.#inFlight.size > 0;
	}

	#clear(): void {
		if (this.#loaded.size > 0) this.#loaded = new Map();
		this.#stale.clear();
		this.#wanted = undefined;
		this.#refreshed = false;
		this.failed = false;
	}

	/** Same rows, fetched again: the first chunk was replaced, so the later ones are out of date. */
	#refresh(): void {
		for (const index of this.#loaded.keys()) this.#stale.add(index);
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
