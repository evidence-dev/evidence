import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	isInternalLink,
	isSafeExternalUrl,
	mergeCurrentSearchParams,
	sanitizeUrl,
	transformInternalLink
} from './transform-internal-link';

describe('URL safety', () => {
	it.each(['http://example.com', 'https://example.com', 'mailto:user@example.com', 'tel:+155****4567'])(
		'accepts the safe external URL %s',
		(href) => {
			expect(isSafeExternalUrl(href)).toBe(true);
			expect(sanitizeUrl(href)).toBe(href);
		}
	);

	it.each([
		'javascript:alert(1)',
		'data:text/html,<script>alert(1)</script>',
		'vbscript:msgbox(1)'
	])('rewrites the unsafe URL %s', (href) => {
		expect(isSafeExternalUrl(href)).toBe(false);
		expect(sanitizeUrl(href)).toBe('about:blank');
		expect(transformInternalLink(href, 'published', {})).toBe('about:blank');
	});

	it('preserves relative links for internal transformation', () => {
		const href = '/project/report';

		expect(isSafeExternalUrl(href)).toBe(false);
		expect(sanitizeUrl(href)).toBe(href);
		expect(isInternalLink(href)).toBe(true);
		expect(transformInternalLink(href, 'published', { organizationId: 'org' })).toBe(
			'/org/project/report'
		);
	});

	it('preserves an omitted optional URL', () => {
		expect(sanitizeUrl(undefined)).toBeUndefined();
	});
});

describe('mergeCurrentSearchParams', () => {
	function setWindowLocation(url: string) {
		const parsed = new URL(url);
		vi.stubGlobal('window', {
			location: {
				href: parsed.href,
				origin: parsed.origin,
				search: parsed.search,
				pathname: parsed.pathname
			}
		});
	}

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('never copies tv or jwe onto same-origin relative or full URLs while still copying filter params', () => {
		setWindowLocation('http://localhost/org/proj/report?region=US&tv=scr_123&jwe=tok_456');

		expect(mergeCurrentSearchParams('/org/proj/other-report')).toBe(
			'/org/proj/other-report?region=US'
		);
		expect(
			mergeCurrentSearchParams(
				'http://localhost/proj/main/home/edit?linkPreviewPath=proj%2Fother-report'
			)
		).toBe('http://localhost/proj/main/home/edit?linkPreviewPath=proj%2Fother-report&region=US');
	});

	it.each([
		'https://external.example.com/path?foo=bar',
		'http://external.example.com/path',
		'mailto:user@example.com',
		'tel:+15551234567'
	])(
		'returns external destination %s unchanged when current URL has filter or credential params',
		(target) => {
			setWindowLocation(
				'https://studio.example.com/org/proj/report?region=US&tv=scr_123&jwe=tok_456'
			);

			expect(mergeCurrentSearchParams(target)).toBe(target);
		}
	);

	it('returns targetHref unchanged when current URL contains only excluded params', () => {
		setWindowLocation(
			'http://localhost/org/proj/report?linkPreviewPath=proj/detail&fullscreen=&tv=scr_123&jwe=tok_456'
		);

		expect(mergeCurrentSearchParams('/org/proj/other-report')).toBe('/org/proj/other-report');
	});
});
