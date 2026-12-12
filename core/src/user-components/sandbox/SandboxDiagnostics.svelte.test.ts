// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import SandboxDiagnostics from './SandboxDiagnostics.svelte';
import { ComponentErrorSource } from '../sandbox-runtime-errors-context.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let target: HTMLElement | undefined;

afterEach(() => {
	if (mounted) unmount(mounted);
	mounted = undefined;
	target?.remove();
	target = undefined;
});

function mountStrip(
	source: ComponentErrorSource | undefined,
	surface: 'edit' | 'preview' | 'published'
) {
	target = document.createElement('div');
	document.body.appendChild(target);
	mounted = mount(SandboxDiagnostics, { target, props: { source, surface } });
	flushSync();
	return () => target?.querySelector<HTMLElement>('[data-sandbox-diagnostics]');
}

describe('SandboxDiagnostics', () => {
	it('shows each distinct message once on an authoring surface, the first inline and the rest on demand', () => {
		const source = new ComponentErrorSource('c1', 'html');
		source.report({ level: 'warn', source: 'script', message: 'first thing' });
		source.report({ level: 'warn', source: 'script', message: 'first thing' });
		source.report({ level: 'error', source: 'console', message: 'second thing' });
		const strip = mountStrip(source, 'edit');
		expect(strip()?.dataset.sandboxDiagnostics).toBe('2');
		expect(strip()?.textContent).toContain('first thing');
		expect(strip()?.textContent).toContain('+1 more');
		expect(strip()?.textContent).not.toContain('second thing');

		strip()?.querySelector('button')?.click();
		flushSync();
		expect(strip()?.textContent).toContain('second thing');
	});

	it('renders nothing for a reader, or when there is nothing to say', () => {
		const source = new ComponentErrorSource('c1', 'html');
		source.report({ level: 'warn', source: 'script', message: 'a note' });
		expect(mountStrip(source, 'published')()).toBeNull();
		unmount(mounted!);
		mounted = undefined;
		expect(mountStrip(new ComponentErrorSource('c2', 'html'), 'preview')()).toBeNull();
	});

	it('appears as entries arrive and goes away when the source is cleared', () => {
		const source = new ComponentErrorSource('c1', 'custom_echart');
		const strip = mountStrip(source, 'preview');
		expect(strip()).toBeNull();
		source.report({ level: 'warn', source: 'script', message: 'late note' });
		flushSync();
		expect(strip()?.textContent).toContain('late note');
		source.clear();
		flushSync();
		expect(strip()).toBeNull();
	});
});
