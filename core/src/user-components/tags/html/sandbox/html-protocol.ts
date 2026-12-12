/**
 * Wire protocol for the `{% html %}` sandbox — the consumer-specific pieces the
 * shared sandbox infra (protocol-base, runtime-bootstrap, SandboxFrame) leaves
 * to each tag: the message-source discriminator, the protocol version, and the
 * init / state-change payload shapes.
 *
 * Data model is PULL, not push: the parent does NOT ship query rows in `init`.
 * Author code asks for a named query's rows on demand via `evidence.query(name)`,
 * which rides the shared correlated request/response channel (kind = `query`).
 * The parent resolves the name against the page's inline queries + SQL files
 * (filters already interpolated) and runs it through the QueryService. This lets
 * one block consume many named queries without exploding the iframe count.
 */
import type { SandboxMode } from '../../../sandbox/protocol-base';
import type { SandboxCrossFilterState } from '../../../sandbox/cross-filter-protocol';

export type {
	CrossFilterClearMessage as HtmlCrossFilterClearMessage,
	CrossFilterRangeMessage as HtmlCrossFilterRangeMessage,
	CrossFilterSelectMessage as HtmlCrossFilterSelectMessage,
	SandboxCrossFilterState as HtmlCrossFilterState
} from '../../../sandbox/cross-filter-protocol';

/** Discriminator so a sibling echart sandbox's messages don't cross wires. */
export const HTML_SANDBOX_MESSAGE_SOURCE = 'evidence-html-sandbox';

/**
 * Bump on ANY wire-format change (init/state-change shape, request kinds) and
 * on any new `evidence.*` capability the runtime bundle must ship (the value
 * also cache-busts the bundle URL). A mismatch makes both sides drop messages
 * until they agree — surfaces a stale cached runtime bundle instead of
 * silently misbehaving.
 */
export const HTML_SANDBOX_PROTOCOL_VERSION = 12;

/**
 * Safe target for `evidence.navigate`: an INTERNAL, absolute app path only.
 * A leading single `/` (rejects `//host` protocol-relative), no backslash
 * (some browsers fold `\` to `/`), and no control chars. This guarantees a
 * same-origin path — it can't be an external URL, a `javascript:`/`data:`
 * scheme (those have no leading `/`), or a protocol-relative host. The parent
 * then routes it through the existing internal-link transform, so a block can
 * only navigate within the app, never off-origin.
 */
export function isSafeInternalPath(path: unknown): path is string {
	if (typeof path !== 'string') return false;
	if (path.length < 1 || path[0] !== '/' || path[1] === '/') return false;
	for (let i = 0; i < path.length; i++) {
		const code = path.charCodeAt(i);
		if (code <= 0x20 || code === 0x5c) return false; // control char / space / backslash
	}
	return true;
}

/**
 * Shape check for an `open-url` target: an absolute `http(s)` URL. Parsing
 * with `URL` (no base) rejects relative paths, `javascript:`/`data:`/`blob:`
 * schemes, and protocol-relative `//host`. This is only the SHAPE gate — the
 * parent separately checks the host against the block's allowed link hosts
 * before opening anything (see `link-hosts.ts`).
 */
export function isSafeExternalUrl(url: unknown): url is string {
	if (typeof url !== 'string' || url.trim() === '') return false;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

/**
 * Dimension mode. `autosize` (no `height=`): body height tracks content and
 * the parent grows the iframe via reported height. `fixed` (`height=N`):
 * body fills the iframe so a `height:100%` author element fills the pinned
 * box (canvas/ECharts/Chart.js).
 *
 * The runtime applies one of these as a class on `<body>` (`evidence-html-autosize`
 * / `evidence-html-fixed`) to activate the matching CSS rules baked into
 * `srcdoc`. Carried in `init` for first paint and in `state-change` so a
 * user-edited `height=` attribute updates the mode without forcing an iframe
 * reload — see the srcdoc invariance contract in `sandbox/srcdoc.ts`.
 */
export type HtmlMode = 'autosize' | 'fixed';

/**
 * Minimum rendered height (px) when the author doesn't set `height=`. The block
 * autosizes to its content height (and the width fills the page), so this is
 * only a floor for the brief pre-render moment and for near-empty bodies — it
 * keeps a loading/empty block visible and selectable rather than collapsing to
 * 0px. Any real content taller than this drives the height. Authors that need a
 * fixed box (or a `height:100%` element to fill it) set `height=`.
 */
export const DEFAULT_HTML_MIN_HEIGHT = 40;

/**
 * Author-supplied values from the tag's `variables={…}` attribute, exposed to
 * author code as `evidence.variables`. Primitive-only by design — postMessage
 * serializes the snapshot to the iframe, so values must structured-clone, and
 * the SDK's diff/comparison is shallow.
 */
export type HtmlVariables = Record<string, string | number | boolean | null | undefined>;

/** Theme info exposed to author code as `evidence.theme`. */
export interface HtmlThemeSnapshot {
	mode: SandboxMode;
	/** Categorical color palette (the resolved theme's default series colors). */
	palette: string[];
	/**
	 * Resolved page/card background color. A `sandbox="allow-scripts"` iframe
	 * (no `allow-same-origin`) does NOT composite transparently in Chromium — it
	 * paints white regardless of the document's CSS — so the runtime paints the
	 * body this color to match the host instead of flashing white (loud in dark
	 * mode). Card-aware so a block inside a card matches the card's bg.
	 */
	background: string;
	/**
	 * Resolved foreground (body text) color for the surface this block sits on.
	 * The runtime mirrors this onto the `--evidence-foreground` CSS var so the
	 * baked base stylesheet renders readable text against `background` in either
	 * mode — without it, plain author markup falls back to UA black and vanishes
	 * on a dark themed surface. Card-aware, same as `background`.
	 */
	foreground: string;
	/** Muted/secondary text color (`--evidence-muted-foreground`): captions, table headers. */
	mutedForeground: string;
	/** Border/divider color (`--evidence-border`): the base stylesheet's tables, rules, cards. */
	border: string;
}

/** Filter id → value snapshot, exposed via `evidence.filters.get()`. */
export type HtmlFiltersSnapshot = Record<string, unknown>;

export interface HtmlInitMessage {
	type: 'init';
	/**
	 * The author's raw HTML+JS body. The runtime injects this into the DOM and
	 * executes its scripts only AFTER `window.evidence` is fully populated, so
	 * author code never observes a half-initialized SDK.
	 */
	html: string;
	variables: HtmlVariables;
	theme: HtmlThemeSnapshot;
	filters: HtmlFiltersSnapshot;
	/** True under PDF/screenshot capture — author should call `evidence.ready()`. */
	printing: boolean;
	/** Dimension mode — controls body sizing CSS. See `HtmlMode`. */
	mode: HtmlMode;
	/** The block's view of the page cross-filter, for `evidence.crossFilter`. */
	crossFilter: SandboxCrossFilterState;
}

/**
 * Parent → sandbox push fired whenever page state (filters, theme, or any
 * value flowing through `variables={…}`) changes. Carries fresh snapshots; the
 * runtime updates `evidence.*` and fires the author's `subscribe` /
 * `onThemeChange` / `filters.subscribe` / `onVariablesChange` callbacks. The
 * author re-queries from their callback (pull model) — the parent never
 * re-pushes rows.
 */
export interface HtmlStateChangeMessage {
	type: 'state-change';
	variables: HtmlVariables;
	theme: HtmlThemeSnapshot;
	filters: HtmlFiltersSnapshot;
	mode: HtmlMode;
	crossFilter: SandboxCrossFilterState;
}

/**
 * Parent → sandbox push fired when the author edits the tag body. The runtime
 * tears down the previous render (resets the SDK's subscriptions and clears the
 * mount) and re-injects the new HTML+JS — so live edits in the editor take
 * effect without the author having to delete and re-add the whole tag.
 */
export interface HtmlChangeMessage {
	type: 'html-change';
	html: string;
}

export type ParentToHtmlMessage = HtmlInitMessage | HtmlStateChangeMessage | HtmlChangeMessage;

/** Correlated request kind: fetch a named query's rows. Payload = `HtmlQueryRequest`. */
export const HTML_QUERY_REQUEST = 'query';

export interface HtmlQueryRequest {
	name: string;
	/** `false` returns the query unfiltered by the page's cross-filter selections (default: filtered). */
	crossFilter?: boolean;
}

/** Reply shape for a `query` request. `evidence.query` returns `rows`. */
export interface HtmlQueryResponse {
	rows: Record<string, unknown>[];
}

/** Correlated request kind: list the pages the viewer can open. No payload. */
export const HTML_PAGES_REQUEST = 'pages';

/** A page the viewer can open; `path` is accepted by `evidence.navigate`. */
export interface HtmlPageEntry {
	title: string;
	path: string;
	project: { name: string; slug: string } | null;
	directory: string | null;
}

export interface HtmlPagesResponse {
	pages: HtmlPageEntry[];
}

/**
 * Fire-and-forget sandbox → parent message: author called
 * `evidence.filters.set(id, value)` to cross-filter the page.
 */
export interface HtmlFilterSetMessage {
	type: 'filter-set';
	id: string;
	value: unknown;
}

/**
 * Fire-and-forget sandbox → parent message: author called
 * `evidence.filters.create(id, value)` to declare a NEW page filter from inside
 * the block (e.g. a hand-rolled dropdown). The parent creates an external
 * filter the block owns for its lifetime, seeded with `value`. Distinct from
 * `filter-set`, which only mutates a filter that already exists.
 */
export interface HtmlFilterCreateMessage {
	type: 'filter-create';
	id: string;
	value: unknown;
	/** Optional column binding — makes the filter auto-apply via the `filters=` prop. */
	column?: string;
}

/**
 * Fire-and-forget sandbox → parent message: author called
 * `evidence.modal.open({ title, html })`. The parent opens its OWN full-page
 * Dialog — backdrop dim, viewport centering, focus trap, scroll-lock, none of
 * which a sandboxed iframe can do to the page — and renders `html` inside it in
 * a NESTED opaque-origin sandbox (a second `{% html %}` runtime with the same
 * CSP + `evidence.*` SDK). The author's markup is never injected into the
 * trusted parent realm: doing so would be XSS into the app and defeat the
 * sandbox. `title` is parent-rendered as plain text in the dialog header.
 */
export interface HtmlModalOpenMessage {
	type: 'modal-open';
	title?: string;
	/** The modal body: HTML+JS, rendered in a nested sandbox (NOT in the parent DOM). */
	html: string;
}

/** Sandbox → parent: author called `evidence.modal.close()`. Has no payload. */
export interface HtmlModalCloseMessage {
	type: 'modal-close';
}

/**
 * Fire-and-forget sandbox → parent message: author called
 * `evidence.navigate(path)` to drill through to another page. `path` is an
 * internal app path (see isSafeInternalPath); the parent routes it through the
 * same internal-link transform + router that markdown links use, so it's
 * scoped to the app and off-origin targets are impossible.
 */
export interface HtmlNavigateMessage {
	type: 'navigate';
	path: string;
}

/**
 * Fire-and-forget sandbox → parent message: author called
 * `evidence.openUrl(url)`, or clicked a link the runtime routes to a new tab
 * (an absolute `http(s)` href, or a `target="_blank"` app path). The iframe
 * has NO popup permission — `window.open` / `target="_blank"` inside it are
 * blocked by the browser — so the PARENT opens the tab. That keeps the
 * sandbox's egress bounded: the parent opens an external URL only if its host
 * is named in the block's own source (or `linkHosts=`), so code running in
 * the frame — a compromised CDN library included — can't use a popup URL to
 * ship query data to an arbitrary host. The viewer's click propagates user
 * activation to the parent, so the popup blocker allows the open.
 */
export interface HtmlOpenUrlMessage {
	type: 'open-url';
	/** Absolute `http(s)` URL, or a safe internal app path (`target="_blank"` link). */
	url: string;
}

// ---- Inbound validators ----
//
// The iframe → parent channel is a transferred MessagePort and the SDK that
// produces these messages is our own code, so they should always be
// well-formed. We still validate at the boundary because the column from
// `filter-create` flows into a SQL predicate (built by ExternalFilter.sql)
// and a malformed value would either generate broken SQL or — in a
// hypothetical future where the runtime bundle is compromised — let author
// code inject SQL via what looks like a column name. Pinning column to a
// strict identifier pattern closes that door regardless.

/**
 * SQL identifier whitelist used to validate the `column` option on
 * `filter-create`. Matches `column`, `schema.table.column`, and the
 * underscore/dollar-sign variants real databases allow. Quoted identifiers
 * (`"My Column"`) deliberately fail — Evidence's builtin filters all bind
 * to bare identifiers, and accepting quoted ones would mean re-implementing
 * per-dialect quoting rules in the validator.
 */
const SQL_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*)*$/;

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

/**
 * Narrow an unknown message to a HtmlFilterSetMessage. Returns null on any
 * shape failure (wrong type, non-string or empty id) so the caller can drop
 * the message and surface a diagnostic. `value` is intentionally `unknown` —
 * filter values are author-controlled and pass through to filter.value as-is;
 * SQL escaping happens inside the filter class.
 */
export function validateFilterSetMessage(message: unknown): HtmlFilterSetMessage | null {
	if (!message || typeof message !== 'object') return null;
	const m = message as Record<string, unknown>;
	if (m.type !== 'filter-set') return null;
	if (!isNonEmptyString(m.id)) return null;
	return { type: 'filter-set', id: m.id, value: m.value };
}

/**
 * Narrow an unknown message to a HtmlFilterCreateMessage. `column` MUST be
 * either omitted or a bare SQL identifier — anything else is rejected.
 * `value` is intentionally unknown, same reasoning as `filter-set`.
 */
export function validateFilterCreateMessage(message: unknown): HtmlFilterCreateMessage | null {
	if (!message || typeof message !== 'object') return null;
	const m = message as Record<string, unknown>;
	if (m.type !== 'filter-create') return null;
	if (!isNonEmptyString(m.id)) return null;
	let column: string | undefined;
	if (m.column !== undefined) {
		if (typeof m.column !== 'string' || !SQL_IDENTIFIER_PATTERN.test(m.column)) {
			return null;
		}
		column = m.column;
	}
	return column !== undefined
		? { type: 'filter-create', id: m.id, value: m.value, column }
		: { type: 'filter-create', id: m.id, value: m.value };
}

/**
 * Narrow an unknown message to a HtmlModalOpenMessage. `content` must be a
 * non-empty string; `title` is kept only if it's a non-empty string. Both are
 * rendered as PLAIN TEXT by the parent, so this only guards the shape — no
 * escaping is needed (a text node can't inject).
 */
export function validateModalOpenMessage(message: unknown): HtmlModalOpenMessage | null {
	if (!message || typeof message !== 'object') return null;
	const m = message as Record<string, unknown>;
	if (m.type !== 'modal-open') return null;
	if (!isNonEmptyString(m.html)) return null;
	return isNonEmptyString(m.title)
		? { type: 'modal-open', title: m.title, html: m.html }
		: { type: 'modal-open', html: m.html };
}

/**
 * Narrow an unknown message to a HtmlNavigateMessage. `path` MUST be a safe
 * internal app path (isSafeInternalPath) — anything that could resolve
 * off-origin (external URL, scheme, protocol-relative `//host`) is rejected
 * here, at the boundary, before the parent hands it to the router.
 */
export function validateNavigateMessage(message: unknown): HtmlNavigateMessage | null {
	if (!message || typeof message !== 'object') return null;
	const m = message as Record<string, unknown>;
	if (m.type !== 'navigate') return null;
	if (!isSafeInternalPath(m.path)) return null;
	return { type: 'navigate', path: m.path };
}

/**
 * Narrow an unknown message to a HtmlOpenUrlMessage. `url` must be either an
 * absolute http(s) URL or a safe internal app path; every other scheme and
 * shape is dropped here. Host allowlisting is the parent's job, after this.
 */
export function validateOpenUrlMessage(message: unknown): HtmlOpenUrlMessage | null {
	if (!message || typeof message !== 'object') return null;
	const m = message as Record<string, unknown>;
	if (m.type !== 'open-url') return null;
	if (!isSafeExternalUrl(m.url) && !isSafeInternalPath(m.url)) return null;
	return { type: 'open-url', url: m.url };
}
