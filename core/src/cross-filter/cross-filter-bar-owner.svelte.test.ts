import { describe, it, expect } from 'vitest';
import { claimCrossFilterBar, ownsCrossFilterBar } from './cross-filter-bar-owner.svelte';

describe('cross-filter bar ownership', () => {
	it('lets the highest-priority pill win within one filters context', () => {
		const report = {};
		const floating = Symbol('floating');
		const inline = Symbol('inline');
		const releases = [
			claimCrossFilterBar(floating, 0, report),
			claimCrossFilterBar(inline, 1, report)
		];
		expect(ownsCrossFilterBar(inline)).toBe(true);
		expect(ownsCrossFilterBar(floating)).toBe(false);
		releases[1]();
		expect(ownsCrossFilterBar(floating)).toBe(true);
		releases[0]();
	});

	it("keeps a pill for a context whose filters another context's pill can't show", () => {
		const report = {};
		const chatMessage = {};
		const reportInline = Symbol('report-inline');
		const chatFloating = Symbol('chat-floating');
		const releases = [
			claimCrossFilterBar(reportInline, 1, report),
			claimCrossFilterBar(chatFloating, 0, chatMessage)
		];
		expect(ownsCrossFilterBar(reportInline)).toBe(true);
		expect(ownsCrossFilterBar(chatFloating)).toBe(true);
		for (const release of releases) release();
	});
});
