// @vitest-environment jsdom
import { mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import JsonViewer from './JsonViewer.svelte';
import { createHighlighter, parseRecord } from './json-record';

describe('json_viewer', () => {
	it('matches configured strings literally, preferring the longest match at a position', () => {
		const highlight = createHighlighter(['', '[x]', '[x][*]', '[x]']);
		expect(highlight('a [x][*] and [x]\n').filter(({ highlighted }) => highlighted)).toEqual([
			{ text: '[x][*]', highlighted: true },
			{ text: '[x]', highlighted: true }
		]);
		expect(highlight('a [X]').some(({ highlighted }) => highlighted)).toBe(false);
	});

	it('distinguishes JSON null from an invalid record', () => {
		expect(parseRecord('null')).toBeNull();
		expect(parseRecord('{invalid')).toBeUndefined();
	});

	it('renders nested fields and literal multiline text, and preserves the original JSON', async () => {
		const text = 'First line\n[review] <script>demo</script>';
		const original = JSON.stringify({ details: { text }, status: ['ok', null] }, null, 2);
		const target = document.createElement('div');
		const component = mount(JsonViewer, {
			target,
			props: { value: original, highlights: ['[review]'] }
		});
		try {
			expect(target.querySelector('mark')?.textContent).toBe('[review]');
			expect(target.querySelector('mark')?.parentElement?.textContent).toBe(text);
			expect(target.querySelector('script')).toBeNull();
			expect(target.querySelector('pre')?.textContent).toBe(original);
			expect(target.querySelectorAll('details').length).toBe(4);
		} finally {
			await unmount(component);
		}
	});
});
