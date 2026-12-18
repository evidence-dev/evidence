import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Explicit auth opt-out for trusted private networks. Only the exact values
 * '1' and 'true' disable auth — anything else (including 'false' or '0') is
 * ignored, so a mis-set value fails closed.
 */
export function authDisabled(): boolean {
	const v = process.env.EVIDENCE_AUTH_DISABLED;
	return v === '1' || v === 'true';
}

/**
 * Constant-time check of an HTTP Basic `Authorization` header against the
 * configured env credentials. Shared by the SvelteKit hook (SSR/API traffic)
 * and the Bun static-file branch in cli/cli/server.ts, which returns before
 * SvelteKit ever sees the request. Lives in cli/cli/ because the evd-adapter
 * only copies that tree into the binary's compile dir.
 *
 * Returns true when auth is not configured (localhost-exempt installs — boot
 * validation is what enforces auth beyond localhost) or explicitly disabled
 * via EVIDENCE_AUTH_DISABLED.
 */
export function checkBasicAuth(header: string | null): boolean {
	if (authDisabled()) return true;
	const user = process.env.EVIDENCE_BASIC_USER;
	const password = process.env.EVIDENCE_BASIC_PASSWORD;
	if (!user || !password) return true;
	if (!header?.startsWith('Basic ')) return false;

	let decoded: string;
	try {
		decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
	} catch {
		return false;
	}
	const sep = decoded.indexOf(':');
	if (sep === -1) return false;

	const eq = (a: string, b: string) => {
		const ab = Buffer.from(a);
		const bb = Buffer.from(b);
		return ab.length === bb.length && timingSafeEqual(ab, bb);
	};
	return eq(decoded.slice(0, sep), user) && eq(decoded.slice(sep + 1), password);
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

export const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackHostHeader(header: string | null): boolean {
	if (!header) return false;
	let hostname: string;
	try {
		hostname = new URL(`http://${header}`).hostname;
	} catch {
		return false;
	}
	return LOOPBACK_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost');
}

// host[:port] characters only: userinfo, paths and %-escapes would make the URL parser read a different host.
const HOST_CHARS = /^[a-z0-9._:[\]-]+$/i;

function hostnameOf(header: string | null): string | null {
	if (!header || !HOST_CHARS.test(header)) return null;
	let hostname: string;
	try {
		hostname = new URL(`http://${header}`).hostname;
	} catch {
		return null;
	}
	if (hostname.startsWith('.') || hostname.includes('..')) return null;
	return hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
}

function allowedHosts(): string[] {
	return (process.env.EVIDENCE_ALLOWED_HOSTS ?? '').split(',').flatMap((entry) => {
		const trimmed = entry.trim();
		const subdomains = trimmed.startsWith('.');
		const hostname = hostnameOf(subdomains ? trimmed.slice(1) : trimmed);
		if (!hostname) return [];
		return [subdomains ? `.${hostname}` : hostname];
	});
}

// Any other name could be pointed at this server by someone else's DNS. A leading dot covers subdomains.
function isAllowedNetworkHost(hostname: string, allowed: string[]): boolean {
	const bare = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
	if (isIP(bare)) return true;
	if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
	return allowed.some((a) =>
		a.startsWith('.') ? hostname === a.slice(1) || hostname.endsWith(a) : hostname === a
	);
}

function blockedHost(hostname: string): Response {
	return new Response(
		`Blocked request. This host ("${hostname}") is not allowed. To allow it, add "${hostname}" to EVIDENCE_ALLOWED_HOSTS (comma-separated) and restart the server.`,
		{ status: 403, headers: { 'X-Content-Type-Options': 'nosniff' } }
	);
}

export function guardHost<A extends unknown[]>(
	bindHost: string,
	passwordRequired: boolean,
	handler: (req: Request, ...rest: A) => Response | Promise<Response>
): (req: Request, ...rest: A) => Response | Promise<Response> {
	if (LOCAL_HOSTS.has(bindHost)) {
		return (req, ...rest) =>
			isLoopbackHostHeader(req.headers.get('host'))
				? handler(req, ...rest)
				: new Response('Forbidden: unexpected Host header', { status: 403 });
	}
	if (passwordRequired) return handler;
	const allowed = allowedHosts();
	return (req, ...rest) => {
		const hostname = hostnameOf(req.headers.get('host'));
		if (hostname === null) {
			return new Response('Forbidden: unexpected Host header', { status: 403 });
		}
		return isAllowedNetworkHost(hostname, allowed) ? handler(req, ...rest) : blockedHost(hostname);
	};
}

/** Headers applied to every response in serve mode. */
export const SERVE_HARDENED_HEADERS: Record<string, string> = {
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'no-referrer',
	'X-Frame-Options': 'DENY'
};

/** Sent by `evidence validate`; a foreign page can't add it without a CORS preflight. */
export const CLI_REQUEST_HEADER = 'x-evidence-cli';
