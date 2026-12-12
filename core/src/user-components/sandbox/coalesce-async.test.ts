import { describe, expect, it } from 'vitest';
import { clearCoalesced, coalesceAsync } from './coalesce-async';

function deferred() {
	let resolve!: () => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('coalesceAsync', () => {
	it('calls a synchronous subscriber every time, in order', () => {
		const seen: number[] = [];
		const cb = coalesceAsync((n: number) => {
			seen.push(n);
		});
		cb(1);
		cb(2);
		cb(3);
		expect(seen).toEqual([1, 2, 3]);
	});

	it('runs an async subscriber one call at a time and once more with the latest arguments', async () => {
		const started: number[] = [];
		const gates: ReturnType<typeof deferred>[] = [];
		const cb = coalesceAsync((n: number) => {
			started.push(n);
			const gate = deferred();
			gates.push(gate);
			return gate.promise;
		});
		cb(1);
		cb(2);
		cb(3);
		expect(started).toEqual([1]);

		gates[0].resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(started).toEqual([1, 3]);

		gates[1].resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(started).toEqual([1, 3]);
	});

	it('keeps running after a rejected render and still surfaces the rejection', async () => {
		const started: number[] = [];
		const gates: ReturnType<typeof deferred>[] = [];
		const cb = coalesceAsync((n: number) => {
			started.push(n);
			const gate = deferred();
			gates.push(gate);
			return gate.promise;
		});
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => {
			unhandled.push(reason);
		};
		process.on('unhandledRejection', onUnhandled);
		try {
			cb(1);
			cb(2);
			gates[0].reject(new Error('render failed'));
			await new Promise((r) => setTimeout(r, 0));
			expect(started).toEqual([1, 2]);
			expect(unhandled.map((e) => (e as Error).message)).toEqual(['render failed']);
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}
	});

	it('drops the queued call on cancel, so an unsubscribed render never runs', async () => {
		const started: number[] = [];
		const gates: ReturnType<typeof deferred>[] = [];
		const cb = coalesceAsync((n: number) => {
			started.push(n);
			const gate = deferred();
			gates.push(gate);
			return gate.promise;
		});
		cb(1);
		cb(2);
		cb.cancel();
		gates[0].resolve();
		await new Promise((r) => setTimeout(r, 0));
		expect(started).toEqual([1]);

		// Cancel only clears what is waiting; a later call still runs.
		cb(3);
		expect(started).toEqual([1, 3]);
	});

	it('clearCoalesced cancels every subscriber and empties the set', async () => {
		const started: string[] = [];
		const gate = deferred();
		const a = coalesceAsync((tag: string) => {
			started.push(tag);
			return gate.promise;
		});
		const b = coalesceAsync((tag: string) => {
			started.push(tag);
		});
		const subs = new Set([a, b]);
		a('a1');
		a('a2');
		clearCoalesced(subs);
		gate.resolve();
		await new Promise((r) => setTimeout(r, 0));
		expect(started).toEqual(['a1']);
		expect(subs.size).toBe(0);
	});

	it('rethrows a synchronous error and accepts the next call', () => {
		let calls = 0;
		const cb = coalesceAsync(() => {
			calls++;
			if (calls === 1) throw new Error('boom');
		});
		expect(() => cb()).toThrow('boom');
		cb();
		expect(calls).toBe(2);
	});
});
