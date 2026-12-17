// SvelteKit's CSRF check skips bodies with no Content-Type, which need no CORS preflight.

import { CLI_REQUEST_HEADER } from '$cli/basic-auth';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// GETs that run warehouse SQL; plain-http remote hosts give no other way to spot a foreign page.
const CLI_ONLY_PATHS = new Set(['/api/validate']);

export type CrossSiteRejection = { status: 403 | 415; message: string };

// Pages stay linkable from any site; the API and every write answer only the app itself.
export function crossSiteRejection(
	method: string,
	pathname: string,
	headers: Headers
): CrossSiteRejection | null {
	const unsafe = !SAFE_METHODS.has(method.toUpperCase());
	if (!unsafe && !pathname.startsWith('/api/')) return null;

	if (isCrossSite(headers)) {
		return { status: 403, message: 'Cross-site requests are not allowed' };
	}

	if (CLI_ONLY_PATHS.has(pathname) && !headers.has(CLI_REQUEST_HEADER)) {
		return { status: 403, message: `This endpoint needs the ${CLI_REQUEST_HEADER} header` };
	}

	// Any other type is one a foreign page can send without a CORS preflight.
	if (unsafe && mediaType(headers.get('content-type')) !== 'application/json') {
		return { status: 415, message: 'Content-Type must be application/json' };
	}

	return null;
}

function isCrossSite(headers: Headers): boolean {
	// Browser-set, so it holds behind proxies that rewrite Host or terminate TLS.
	const fetchSite = headers.get('sec-fetch-site');
	if (fetchSite) return fetchSite !== 'same-origin' && fetchSite !== 'none';
	// Absent on plain-http remote hosts, where Origin can't be matched; the JSON rule covers those.
	return headers.get('origin') === 'null';
}

function mediaType(contentType: string | null): string {
	return (contentType ?? '').split(';')[0].trim().toLowerCase();
}
