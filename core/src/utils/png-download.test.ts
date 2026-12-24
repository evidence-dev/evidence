// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	registerSandboxFrameCapture,
	unregisterSandboxFrameCapture
} from '../user-components/sandbox/png-capture-registry';

// Minimal 1x1 PNG (starts with the 8-byte PNG signature 89 50 4e 47 0d 0a 1a 0a -> iVBORw0KGgo=)
const VALID_PNG_DATA_URL =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const { toPngMock } = vi.hoisted(() => ({
	toPngMock: vi.fn()
}));

vi.mock('html-to-image', () => ({
	toPng: toPngMock
}));

vi.mock('svelte-sonner', () => ({
	toast: {
		loading: vi.fn(() => 'loading-toast'),
		dismiss: vi.fn(),
		success: vi.fn(),
		error: vi.fn()
	}
}));

describe('downloadPng', () => {
	let clickSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		document.body.innerHTML = '';
		toPngMock.mockReset();
		toPngMock.mockResolvedValue('data:image/png;base64,capture');
		clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
	});

	afterEach(() => {
		clickSpy.mockRestore();
	});

	it('does not force credentialed fetches when capturing images', async () => {
		const { downloadPng } = await import('./png-download');
		const target = document.createElement('div');
		target.setAttribute('data-markdoc-content', '');
		Object.defineProperty(target, 'getBoundingClientRect', {
			value: () => ({ width: 100, height: 50 })
		});

		const image = document.createElement('img');
		image.setAttribute('src', 'https://example.public.blob.vercel-storage.com/images/foo.png');
		image.setAttribute(
			'srcset',
			'https://example.public.blob.vercel-storage.com/images/foo-2x.png 2x'
		);
		image.setAttribute('sizes', '100vw');
		target.appendChild(image);
		document.body.appendChild(target);

		await downloadPng({ filename: 'report' });

		expect(toPngMock).toHaveBeenCalledWith(
			target,
			expect.not.objectContaining({
				fetchRequestInit: expect.anything()
			})
		);
		expect(image.getAttribute('src')).toBe(
			'https://example.public.blob.vercel-storage.com/images/foo.png'
		);
		expect(image.getAttribute('srcset')).toBe(
			'https://example.public.blob.vercel-storage.com/images/foo-2x.png 2x'
		);
		expect(image.getAttribute('sizes')).toBe('100vw');
		expect(clickSpy).toHaveBeenCalledOnce();
	});

	it('overlays a valid base64 PNG data URL returned by a registered sandbox iframe during capturePng', async () => {
		const { capturePng } = await import('./png-download');
		const target = document.createElement('div');
		Object.defineProperty(target, 'getBoundingClientRect', {
			value: () => ({ left: 0, top: 0, width: 200, height: 100 })
		});
		const wrapper = document.createElement('div');
		wrapper.style.position = 'relative';
		Object.defineProperty(wrapper, 'getBoundingClientRect', {
			value: () => ({ left: 0, top: 0, width: 200, height: 100 })
		});
		const iframe = document.createElement('iframe');
		Object.defineProperty(iframe, 'getBoundingClientRect', {
			value: () => ({ left: 0, top: 0, width: 200, height: 100 })
		});
		wrapper.appendChild(iframe);
		target.appendChild(wrapper);
		document.body.appendChild(target);

		registerSandboxFrameCapture(iframe, async () => VALID_PNG_DATA_URL);

		let seenOverlaySrcs: string[] = [];
		toPngMock.mockImplementation(async () => {
			seenOverlaySrcs = Array.from(wrapper.querySelectorAll('img')).map(
				(img) => img.getAttribute('src') ?? ''
			);
			return VALID_PNG_DATA_URL;
		});

		try {
			await capturePng(target);
			expect(seenOverlaySrcs).toEqual([VALID_PNG_DATA_URL]);
			expect(wrapper.querySelectorAll('img')).toHaveLength(0);
		} finally {
			unregisterSandboxFrameCapture(iframe);
		}
	});

	it.each([
		'https://attacker.example/leak?secret=1',
		'http://attacker.example/leak.png',
		'//attacker.example/leak.png',
		'/api/internal/secret',
		'javascript:alert(1)',
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=',
		'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/',
		'data:image/png,not-base64',
		'data:image/png;base64,not-a-png-header!!',
		'data:image/png;base64,aGVsbG93b3JsZDEyMzQ1Ng=='
	])(
		'refuses to set img.src or append an overlay when a sandbox capture resolves to %s',
		async (maliciousUrl: string) => {
			const { capturePng } = await import('./png-download');
			const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const srcSpy = vi.spyOn(HTMLImageElement.prototype, 'src', 'set');

			const target = document.createElement('div');
			Object.defineProperty(target, 'getBoundingClientRect', {
				value: () => ({ left: 0, top: 0, width: 200, height: 100 })
			});
			const wrapper = document.createElement('div');
			wrapper.style.position = 'relative';
			const iframe = document.createElement('iframe');
			wrapper.appendChild(iframe);
			target.appendChild(wrapper);
			document.body.appendChild(target);

			registerSandboxFrameCapture(iframe, async () => maliciousUrl);

			let overlaysDuringToPng = -1;
			toPngMock.mockImplementation(async () => {
				overlaysDuringToPng = wrapper.querySelectorAll('img').length;
				return VALID_PNG_DATA_URL;
			});

			try {
				await capturePng(target);
				expect(overlaysDuringToPng).toBe(0);
				expect(srcSpy).not.toHaveBeenCalled();
				expect(warnSpy).toHaveBeenCalled();
			} finally {
				unregisterSandboxFrameCapture(iframe);
				srcSpy.mockRestore();
				warnSpy.mockRestore();
			}
		}
	);
});

describe('isValidPngDataUrl', () => {
	it('accepts valid base64 PNG data URLs with the 8-byte PNG signature', async () => {
		const { isValidPngDataUrl } = await import('./png-download');
		expect(isValidPngDataUrl(VALID_PNG_DATA_URL)).toBe(true);
		expect(isValidPngDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
	});

	it('rejects external URLs, other schemes, non-PNG data URLs, malformed base64, and non-PNG headers', async () => {
		const { isValidPngDataUrl } = await import('./png-download');
		const invalidCases: unknown[] = [
			'',
			null,
			undefined,
			123,
			{},
			'https://attacker.example/leak.png',
			'http://attacker.example/leak.png',
			'//attacker.example/leak.png',
			'/relative/path.png',
			'relative/path.png',
			'javascript:alert(1)',
			'blob:https://app.example/1234',
			'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=',
			'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/',
			'data:image/png,raw-bytes',
			'data:image/png;charset=utf-8;base64,iVBORw0KGgo=',
			'data:image/png;base64,',
			'data:image/png;base64,iVBORw0KGg==', // only 7 bytes
			'data:image/png;base64,iVBORw0KGgo=extra', // padding in the middle
			'data:image/png;base64,iVBORw0KGgo===', // invalid padding
			'data:image/png;base64,iVBORw0KGgo!@#$', // invalid base64 chars
			'data:image/png;base64,iVBORw0KGgo\nhttps://evil.example', // whitespace / newline
			'data:image/png;base64,aGVsbG93b3JsZA==' // valid base64 ("helloworld"), wrong magic bytes
		];
		for (const input of invalidCases) {
			expect(isValidPngDataUrl(input), `expected false for ${String(input)}`).toBe(false);
		}
	});
});
