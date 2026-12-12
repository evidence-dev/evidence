export type CoalescedCallback<A extends unknown[]> = ((...args: A) => void) & {
	/** Drop a call waiting on the running one, so nothing fires after the subscriber is gone. */
	cancel(): void;
};

/**
 * A subscriber that awaits (`evidence.subscribe(async () => { rows = await evidence.query(…) })`)
 * races itself: two selections in quick succession start two renders, and whichever query answers
 * last paints, even when it was asked first. Run it one call at a time instead, and once more
 * with the latest arguments after it settles when changes arrived meanwhile.
 */
export function coalesceAsync<A extends unknown[]>(
	cb: (...args: A) => unknown
): CoalescedCallback<A> {
	let running = false;
	let pending: A | undefined;

	function finish(): void {
		running = false;
		if (!pending) return;
		const next = pending;
		pending = undefined;
		run(next);
	}

	function run(args: A): void {
		running = true;
		let result: unknown;
		try {
			result = cb(...args);
		} catch (error) {
			running = false;
			throw error;
		}
		if (!(result instanceof Promise)) {
			running = false;
			return;
		}
		// Re-reject so an author's failed render still surfaces as an unhandled rejection in the diagnostics feed.
		result.then(finish, (error: unknown) => {
			finish();
			return Promise.reject(error);
		});
	}

	const call = (...args: A) => {
		if (running) {
			pending = args;
			return;
		}
		run(args);
	};
	call.cancel = () => {
		pending = undefined;
	};
	return call;
}

/** Cancel every subscriber's queued call and forget them. */
export function clearCoalesced<A extends unknown[]>(subs: Set<CoalescedCallback<A>>): void {
	for (const sub of subs) sub.cancel();
	subs.clear();
}
