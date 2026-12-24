/**
 * Builds the locked-down `srcdoc` HTML used by every sandboxed component.
 * Each consumer passes its own runtime URL and body mount markup. The
 * document scaffold and the DEFAULT CSP live here so custom_echart and any
 * future sandbox tag share one baseline security model. A consumer may pass
 * its own `csp` when it legitimately needs a different policy (e.g. the html
 * block allowing allowlisted CDN scripts) — but the opaque-origin +
 * no-same-origin isolation enforced by the iframe element is non-negotiable
 * and independent of the CSP.
 *
 * Threat model: the iframe is `sandbox="allow-scripts"` WITHOUT
 * `allow-same-origin`, so it runs at an opaque origin (no parent cookie/DOM
 * access, no self-unsandbox). On that frame, CSP `'self'` matches nothing,
 * which is why `script-src` must name the concrete origin the bundle is
 * served from. `connect-src 'none'` + remote-free `img-src` close network
 * egress so author code can compute and render but cannot exfiltrate the
 * data it's handed.
 *
 * `frame-ancestors` and `sandbox` can't be set via meta and don't need to
 * be: srcdoc has no URL to be independently framed or navigated to, and
 * the sandbox attribute is enforced by the iframe element itself.
 *
 * ## Srcdoc invariance contract (applies to EVERY input on this function)
 *
 * Every value embedded in srcdoc is bootloader state. The browser reloads
 * the iframe whenever the `srcdoc` attribute changes, with no acknowledgement
 * back to the parent, destroying every in-iframe state (SDK, DOM, message
 * port). The parent has no native hook to know it needs to re-handshake.
 *
 * Therefore: srcdoc must be a pure function of values that DO NOT CHANGE
 * for the iframe's lifetime. Anything that can legitimately change while
 * the user is on the page — content, theme, filters, dimensions, mode,
 * variables — must flow through the init payload (first delivery) and
 * post-handshake channel messages (updates), NOT through srcdoc.
 *
 * The one acknowledged exception is `initialBackgroundColor`, which affects
 * the iframe's first paint before any init message can arrive. The consumer
 * snapshots it at iframe creation with `untrack` and never updates it
 * thereafter; the runtime takes over via `theme` messages after handshake.
 * The same exception applies to `bodyHtml`: consumers may pin reactive
 * inputs at first compute, but anything that needs to change later MUST
 * NOT influence srcdoc.
 *
 * `SandboxFrame.svelte` enforces this by `untrack`-ing both `bodyHtml` and
 * `initialBackgroundColor` so a future regression where a consumer derives
 * one of these from reactive state cannot silently force iframe reloads.
 */

export interface BuildSandboxSrcdocOptions {
	/** Absolute origin serving the runtime bundle (typically `window.location.origin`). */
	origin: string;
	/** Full URL to the consumer's runtime script, version-pinned by the consumer. */
	runtimeUrl: string;
	/** Invariant frame ID baked into `<body>` so `bootSandbox` knows it before `init` arrives. */
	instanceId?: string;
	/**
	 * Markup placed inside `<body>` before the runtime script. Use this for
	 * any mount points the runtime expects (e.g. `<div id="evidence-echart"></div>`)
	 * AND for static `<style>` rules the runtime later toggles via classes
	 * on `<body>` (e.g. autosize vs fixed dimension modes).
	 *
	 * MUST be invariant for the iframe's lifetime — see the srcdoc invariance
	 * contract above. SandboxFrame.svelte pins this value with `untrack` so a
	 * reactive bodyHtml accidentally derived from changing state cannot force
	 * iframe reloads. If you need runtime-conditional behavior, encode every
	 * variant in this string and toggle a class from the iframe runtime.
	 */
	bodyHtml?: string;
	/**
	 * Background color to paint on the iframe body on first frame. Without
	 * this, the iframe paints the browser default (white) until the runtime
	 * loads and applies its own bg — producing a visible flash on every
	 * chart load, especially in dark mode where the contrast is loud.
	 *
	 * Consumers compute this from their resolved theme (the same value
	 * getThemeToken would produce for a host-rendered chart at the same
	 * position) and pass it in. The runtime can still update the body bg
	 * later (e.g. on a theme message) — this just paints the right color
	 * BEFORE the runtime is alive.
	 */
	initialBackgroundColor?: string;
	/**
	 * Full Content-Security-Policy string for the iframe document. Omit to use
	 * the locked-down default (see `buildDefaultSandboxCsp`), which is what
	 * `custom_echart` uses. Consumers that legitimately need a different policy
	 * — e.g. the html block allowing allowlisted CDN scripts, or an opt-in
	 * network tier — pass their own here. The opaque-origin + no-same-origin
	 * isolation is enforced by the iframe element regardless; this only governs
	 * what the author's own code can load/reach.
	 */
	csp?: string;
}

export const SANDBOX_WEBRTC_GUARD_SCRIPT = [
	'(() => {',
	'	const defineProp = Object.defineProperty;',
	'	const getOwnDesc = Object.getOwnPropertyDescriptor;',
	'	const apply = Reflect.apply;',
	'	const construct = Reflect.construct;',
	'	const elemQSA = typeof Element !== "undefined" && Element.prototype.querySelectorAll;',
	'	const docQSA = typeof Document !== "undefined" && Document.prototype.querySelectorAll;',
	'	const fragQSA = typeof DocumentFragment !== "undefined" && DocumentFragment.prototype.querySelectorAll;',
	'	const elemRemove = typeof Element !== "undefined" && Element.prototype.remove;',
	'	const nodeTypeGetter = typeof Node !== "undefined" && getOwnDesc(Node.prototype, "nodeType")?.get;',
	'	const tagNameGetter = typeof Element !== "undefined" && getOwnDesc(Element.prototype, "tagName")?.get;',
	'	const localNameGetter = typeof Element !== "undefined" && getOwnDesc(Element.prototype, "localName")?.get;',
	'	const shadowRootGetter = typeof Element !== "undefined" && getOwnDesc(Element.prototype, "shadowRoot")?.get;',
	'	const namespaceURIGetter = typeof Element !== "undefined" && getOwnDesc(Element.prototype, "namespaceURI")?.get;',
	'	const parentElementGetter = typeof Node !== "undefined" && getOwnDesc(Node.prototype, "parentElement")?.get;',
	'	const rangeStartContainerGetter = typeof Range !== "undefined" && getOwnDesc(Range.prototype, "startContainer")?.get;',
	'	const docImplementationGetter = typeof Document !== "undefined" && getOwnDesc(Document.prototype, "implementation")?.get;',
	'	const origCreateHTMLDocument = typeof DOMImplementation !== "undefined" && DOMImplementation.prototype?.createHTMLDocument;',
	'	const origCreateElementNS = typeof Document !== "undefined" && Document.prototype.createElementNS;',
	'	const tplContentGetter = typeof HTMLTemplateElement !== "undefined" && getOwnDesc(HTMLTemplateElement.prototype, "content")?.get;',
	'	const docReadyStateGetter = typeof Document !== "undefined" && getOwnDesc(Document.prototype, "readyState")?.get;',
	'	const winLengthGetter = getOwnDesc(window, "length")?.get;',
	'	const origCreateElement = typeof Document !== "undefined" && Document.prototype.createElement;',
	'	const frameTagRe = /^(?:[a-z0-9_.-]+:)?(?:iframe|frame|object|embed)$/i;',
	'	const names = [',
	"		'RTCPeerConnection',",
	"		'webkitRTCPeerConnection',",
	"		'mozRTCPeerConnection',",
	"		'RTCDataChannel',",
	"		'RTCDataChannelEvent',",
	"		'RTCSessionDescription',",
	"		'RTCIceCandidate',",
	"		'RTCIceTransport',",
	"		'RTCDtlsTransport',",
	"		'RTCSctpTransport',",
	"		'RTCRtpSender',",
	"		'RTCRtpReceiver',",
	"		'RTCRtpTransceiver',",
	"		'RTCDTMFSender',",
	"		'RTCDTMFToneChangeEvent',",
	"		'RTCTrackEvent',",
	"		'RTCStatsReport',",
	"		'RTCError',",
	"		'RTCErrorEvent',",
	"		'RTCCertificate',",
	"		'RTCEncodedAudioFrame',",
	"		'RTCEncodedVideoFrame',",
	"		'RTCRtpScriptTransform'",
	'	];',
	'	const lock = (target) => {',
	'		if (!target) return;',
	'		for (let i = 0; i < names.length; i++) {',
	'			try {',
	'				defineProp(target, names[i], {',
	'					value: undefined,',
	'					writable: false,',
	'					configurable: false',
	'				});',
	'			} catch {}',
	'		}',
	'	};',
	'	lock(window);',
	'	lock(globalThis);',
	'	// Cancel any in-frame navigation away from srcdoc (e.g. location.href = "data:..." or "javascript:...")',
	'	// before a new document can create an unguarded Window. Verified in headless Chromium;',
	'	// in browsers where window.stop() inside beforeunload only halts the current document load',
	'	// rather than a pending navigation, frame self-navigation is a documented residual limitation',
	'	// of srcdoc sandboxes when script-src allows inline scripts (html, custom_map).',
	'	if (typeof window.stop === "function" && typeof window.addEventListener === "function") {',
	'		const origStop = window.stop.bind(window);',
	'		const origAddEventListener = window.addEventListener.bind(window);',
	'		const origSetTimeout = typeof window.setTimeout === "function" ? window.setTimeout.bind(window) : null;',
	'		const resolvedPromise = typeof Promise === "function" ? Promise.resolve() : null;',
	'		const origPromiseThen = resolvedPromise && typeof Promise.prototype.then === "function" ? Promise.prototype.then.bind(resolvedPromise) : null;',
	'		origAddEventListener("beforeunload", (e) => {',
	'			try { e.stopImmediatePropagation(); } catch {}',
	'			try { origStop(); } catch {}',
	'			if (origPromiseThen) origPromiseThen(() => { try { origStop(); } catch {} });',
	'			if (origSetTimeout) origSetTimeout(() => { try { origStop(); } catch {} }, 0);',
	'		}, true);',
	'	}',
	'	if ("open" in window) {',
	'		try {',
	'			defineProp(window, "open", {',
	'				value: function () {',
	'					throw new DOMException("window.open is disabled in sandbox", "SecurityError");',
	'				},',
	'				writable: false,',
	'				configurable: false',
	'			});',
	'		} catch {}',
	'	}',
	'	const lockChildWindows = () => {',
	'		const len = winLengthGetter ? apply(winLengthGetter, window, []) : window.length;',
	'		for (let i = 0; i < len; i++) {',
	'			try { lock(window[i]); } catch {}',
	'		}',
	'	};',
	'	const isFrameTag = (v) => frameTagRe.test(String(v));',
	'	const hasFrameNodes = (root) => {',
	'		if (!root || typeof root !== "object") return false;',
	'		let nt = 0;',
	'		try { nt = nodeTypeGetter ? apply(nodeTypeGetter, root, []) : root.nodeType; } catch { return false; }',
	'		if (nt === 1) {',
	'			const tag = (localNameGetter ? apply(localNameGetter, root, []) : (tagNameGetter ? apply(tagNameGetter, root, []) : root.tagName)) || "";',
	'			if (isFrameTag(tag)) return true;',
	'			if (/^template$/i.test(String(tag)) && tplContentGetter) {',
	'				try {',
	'					const c = apply(tplContentGetter, root, []);',
	'					if (c && hasFrameNodes(c)) return true;',
	'				} catch {}',
	'			}',
	'			if (shadowRootGetter) {',
	'				try {',
	'					const sr = apply(shadowRootGetter, root, []);',
	'					if (sr && hasFrameNodes(sr)) return true;',
	'				} catch {}',
	'			}',
	'		}',
	'		const qsa = nt === 1 ? elemQSA : nt === 9 ? docQSA : nt === 11 ? fragQSA : null;',
	'		if (!qsa) return false;',
	'		try {',
	'			if (apply(qsa, root, ["iframe, frame, object, embed"]).length > 0) return true;',
	'			const tpls = apply(qsa, root, ["template"]);',
	'			if (tplContentGetter) {',
	'				for (let i = 0; i < tpls.length; i++) {',
	'					const c = apply(tplContentGetter, tpls[i], []);',
	'					if (c && hasFrameNodes(c)) return true;',
	'				}',
	'			}',
	'		} catch {}',
	'		return false;',
	'	};',
	'	const elemInnerHTMLSetter = typeof Element !== "undefined" && getOwnDesc(Element.prototype, "innerHTML")?.set;',
	'	const elemSetHTMLUnsafe = typeof Element !== "undefined" && Element.prototype.setHTMLUnsafe;',
	'	const assertNoFrameMarkup = (html, unsafe = false, ctxEl = null) => {',
	'		const str = String(html);',
	'		if (!/(?:iframe|frame|object|embed)/i.test(str)) return;',
	'		if (origCreateElement && elemInnerHTMLSetter && tplContentGetter && docImplementationGetter && origCreateHTMLDocument) {',
	'			const impl = apply(docImplementationGetter, document, []);',
	'			const inertDoc = apply(origCreateHTMLDocument, impl, [""]);',
	'			const tpl = apply(origCreateElement, inertDoc, ["template"]);',
	'			if (unsafe && elemSetHTMLUnsafe) apply(elemSetHTMLUnsafe, tpl, [str]);',
	'			else apply(elemInnerHTMLSetter, tpl, [str]);',
	'			const frag = apply(tplContentGetter, tpl, []);',
	'			if (!frag || hasFrameNodes(frag)) {',
	'				throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'			}',
	'			if (ctxEl && typeof ctxEl === "object") {',
	'				let ns = null;',
	'				let tag = "div";',
	'				try {',
	'					if (namespaceURIGetter) ns = apply(namespaceURIGetter, ctxEl, []);',
	'					const t = localNameGetter ? apply(localNameGetter, ctxEl, []) : (tagNameGetter ? apply(tagNameGetter, ctxEl, []) : ctxEl.tagName);',
	'					if (t) tag = String(t);',
	'				} catch {}',
	'				const cloneCtx = ns && origCreateElementNS ? apply(origCreateElementNS, inertDoc, [ns, tag]) : apply(origCreateElement, inertDoc, [tag]);',
	'				if (unsafe && elemSetHTMLUnsafe) apply(elemSetHTMLUnsafe, cloneCtx, [str]);',
	'				else apply(elemInnerHTMLSetter, cloneCtx, [str]);',
	'				if (hasFrameNodes(cloneCtx)) {',
	'					throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'				}',
	'			}',
	'			return;',
	'		}',
	'		throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'	};',
	'	const sweepNode = (root) => {',
	'		if (!root || typeof root !== "object") return;',
	'		let nt = 0;',
	'		try { nt = nodeTypeGetter ? apply(nodeTypeGetter, root, []) : root.nodeType; } catch { return; }',
	'		if (nt === 1) {',
	'			const tag = (localNameGetter ? apply(localNameGetter, root, []) : (tagNameGetter ? apply(tagNameGetter, root, []) : root.tagName)) || "";',
	'			if (isFrameTag(tag)) {',
	'				try { if (elemRemove) apply(elemRemove, root, []); } catch {}',
	'				return;',
	'			}',
	'			if (/^template$/i.test(String(tag)) && tplContentGetter) {',
	'				try {',
	'					const c = apply(tplContentGetter, root, []);',
	'					if (c) sweepNode(c);',
	'				} catch {}',
	'			}',
	'			if (shadowRootGetter) {',
	'				try {',
	'					const sr = apply(shadowRootGetter, root, []);',
	'					if (sr) sweepNode(sr);',
	'				} catch {}',
	'			}',
	'		}',
	'		const qsa = nt === 1 ? elemQSA : nt === 9 ? docQSA : nt === 11 ? fragQSA : null;',
	'		if (!qsa) return;',
	'		try {',
	'			const frames = apply(qsa, root, ["iframe, frame, object, embed"]);',
	'			for (let i = 0; i < frames.length; i++) {',
	'				try { if (elemRemove) apply(elemRemove, frames[i], []); } catch {}',
	'			}',
	'			const tpls = apply(qsa, root, ["template"]);',
	'			if (tplContentGetter) {',
	'				for (let i = 0; i < tpls.length; i++) {',
	'					try {',
	'						const c = apply(tplContentGetter, tpls[i], []);',
	'						if (c) sweepNode(c);',
	'					} catch {}',
	'				}',
	'			}',
	'		} catch {}',
	'	};',
	'	if (typeof DOMImplementation !== "undefined" && DOMImplementation.prototype) {',
	'		for (const fn of ["createDocument", "createHTMLDocument"]) {',
	'			const orig = DOMImplementation.prototype[fn];',
	'			if (typeof orig !== "function") continue;',
	'			defineProp(DOMImplementation.prototype, fn, {',
	'				value: function (...args) {',
	'					if (fn === "createDocument" && isFrameTag(args[1])) {',
	'						throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'					}',
	'					const doc = apply(orig, this, args);',
	'					sweepNode(doc);',
	'					return doc;',
	'				},',
	'				writable: false,',
	'				configurable: false',
	'			});',
	'		}',
	'	}',
	'	for (const fn of ["createElement", "createElementNS"]) {',
	'		const orig = Document.prototype[fn];',
	'		if (typeof orig !== "function") continue;',
	'		defineProp(Document.prototype, fn, {',
	'			value: function (...args) {',
	'				const tag = fn === "createElement" ? args[0] : args[1];',
	'				if (isFrameTag(tag)) {',
	'					throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'				}',
	'				const el = apply(orig, this, args);',
	'				if (hasFrameNodes(el)) {',
	'					throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'				}',
	'				return el;',
	'			},',
	'			writable: false,',
	'			configurable: false',
	'		});',
	'	}',
	'	if (typeof Document !== "undefined") {',
	'		if (typeof Document.prototype?.parseHTMLUnsafe === "function") {',
	'			const origParseHTML = Document.prototype.parseHTMLUnsafe;',
	'			defineProp(Document.prototype, "parseHTMLUnsafe", {',
	'				value: function (...args) {',
	'					assertNoFrameMarkup(args[0], true);',
	'					const doc = apply(origParseHTML, this, args);',
	'					sweepNode(doc);',
	'					return doc;',
	'				},',
	'				writable: false,',
	'				configurable: false',
	'			});',
	'		}',
	'		if (typeof Document.parseHTMLUnsafe === "function") {',
	'			const origStaticParseHTML = Document.parseHTMLUnsafe;',
	'			defineProp(Document, "parseHTMLUnsafe", {',
	'				value: function (...args) {',
	'					assertNoFrameMarkup(args[0], true);',
	'					const doc = apply(origStaticParseHTML, this, args);',
	'					sweepNode(doc);',
	'					return doc;',
	'				},',
	'				writable: false,',
	'				configurable: false',
	'			});',
	'		}',
	'	}',
	'	if (typeof DOMParser !== "undefined" && DOMParser.prototype && typeof DOMParser.prototype.parseFromString === "function") {',
	'		const origParse = DOMParser.prototype.parseFromString;',
	'		defineProp(DOMParser.prototype, "parseFromString", {',
	'			value: function (...args) {',
	'				assertNoFrameMarkup(args[0]);',
	'				const doc = apply(origParse, this, args);',
	'				sweepNode(doc);',
	'				return doc;',
	'			},',
	'			writable: false,',
	'			configurable: false',
	'		});',
	'	}',
	'	for (const [Proto, prop] of [',
	'		[typeof Element !== "undefined" && Element.prototype, "innerHTML"],',
	'		[typeof Element !== "undefined" && Element.prototype, "outerHTML"],',
	'		[typeof ShadowRoot !== "undefined" && ShadowRoot.prototype, "innerHTML"]',
	'	]) {',
	'		if (!Proto) continue;',
	'		const desc = getOwnDesc(Proto, prop);',
	'		if (desc && desc.set) {',
	'			defineProp(Proto, prop, {',
	'				get: desc.get,',
	'				set(val) {',
	'					let ctx = this;',
	'					if (prop === "outerHTML" && parentElementGetter) {',
	'						try { ctx = apply(parentElementGetter, this, []) || this; } catch {}',
	'					}',
	'					assertNoFrameMarkup(val, false, ctx);',
	'					apply(desc.set, this, [val]);',
	'					sweepNode(this);',
	'					lockChildWindows();',
	'				},',
	'				enumerable: desc.enumerable,',
	'				configurable: false',
	'			});',
	'		}',
	'	}',
	'	for (const [Proto, prop] of [',
	'		[typeof Document !== "undefined" && Document.prototype, "designMode"],',
	'		[typeof HTMLElement !== "undefined" && HTMLElement.prototype, "contentEditable"]',
	'	]) {',
	'		if (!Proto) continue;',
	'		const desc = getOwnDesc(Proto, prop);',
	'		if (desc && desc.set) {',
	'			defineProp(Proto, prop, {',
	'				get: desc.get,',
	'				set() {',
	'					throw new DOMException(prop + " is disabled in sandbox", "SecurityError");',
	'				},',
	'				enumerable: desc.enumerable,',
	'				configurable: false',
	'			});',
	'		}',
	'	}',
	'	for (const [Proto, methods] of [',
	'		[typeof Element !== "undefined" && Element.prototype, ["insertAdjacentHTML", "insertAdjacentElement", "append", "prepend", "before", "after", "replaceWith", "replaceChildren", "setHTMLUnsafe"]],',
	'		[typeof CharacterData !== "undefined" && CharacterData.prototype, ["before", "after", "replaceWith"]],',
	'		[typeof DocumentType !== "undefined" && DocumentType.prototype, ["before", "after", "replaceWith"]],',
	'		[typeof Node !== "undefined" && Node.prototype, ["appendChild", "insertBefore", "replaceChild", "cloneNode"]],',
	'		[typeof Document !== "undefined" && Document.prototype, ["open", "write", "writeln", "execCommand", "append", "prepend", "replaceChildren", "importNode", "adoptNode"]],',
	'		[typeof DocumentFragment !== "undefined" && DocumentFragment.prototype, ["append", "prepend", "replaceChildren"]],',
	'		[typeof ShadowRoot !== "undefined" && ShadowRoot.prototype, ["append", "prepend", "replaceChildren", "setHTMLUnsafe"]],',
	'		[typeof Range !== "undefined" && Range.prototype, ["createContextualFragment", "insertNode", "surroundContents"]]',
	'	]) {',
	'		if (!Proto) continue;',
	'		for (const m of methods) {',
	'			const orig = Proto[m];',
	'			if (typeof orig !== "function") continue;',
	'			defineProp(Proto, m, {',
	'				value: function (...args) {',
	'					if (m === "open" || m === "execCommand") {',
	'						throw new DOMException(m + " is disabled in sandbox", "SecurityError");',
	'					} else if (m === "write" || m === "writeln") {',
	'						if (docReadyStateGetter && apply(docReadyStateGetter, this, []) !== "loading") {',
	'							throw new DOMException("document.open is disabled in sandbox", "SecurityError");',
	'						}',
	'						assertNoFrameMarkup(args.join(""), true);',
	'					} else if (m === "setHTMLUnsafe") {',
	'						assertNoFrameMarkup(args[0], true, this);',
	'					} else if (m === "createContextualFragment") {',
	'						let rCtx = null;',
	'						if (rangeStartContainerGetter) {',
	'							try {',
	'								const sc = apply(rangeStartContainerGetter, this, []);',
	'								const snt = sc && nodeTypeGetter ? apply(nodeTypeGetter, sc, []) : 0;',
	'								rCtx = snt === 1 ? sc : (sc && parentElementGetter ? apply(parentElementGetter, sc, []) : null);',
	'							} catch {}',
	'						}',
	'						assertNoFrameMarkup(args[0], false, rCtx);',
	'					} else if (m === "insertAdjacentHTML") {',
	'						const pos = String(args[0]).toLowerCase();',
	'						let iaCtx = this;',
	'						if ((pos === "beforebegin" || pos === "afterend") && parentElementGetter) {',
	'							try { iaCtx = apply(parentElementGetter, this, []) || this; } catch {}',
	'						}',
	'						assertNoFrameMarkup(args[1], false, iaCtx);',
	'					}',
	'					for (let i = 0; i < args.length; i++) {',
	'						if (hasFrameNodes(args[i])) {',
	'							throw new DOMException("Nested frames are disabled in sandbox", "SecurityError");',
	'						}',
	'					}',
	'					const res = apply(orig, this, args);',
	'					sweepNode(res);',
	'					lockChildWindows();',
	'					return res;',
	'				},',
	'				writable: false,',
	'				configurable: false',
	'			});',
	'		}',
	'	}',
	'	for (const Proto of [',
	'		typeof HTMLIFrameElement !== "undefined" && HTMLIFrameElement.prototype,',
	'		typeof HTMLFrameElement !== "undefined" && HTMLFrameElement.prototype,',
	'		typeof HTMLObjectElement !== "undefined" && HTMLObjectElement.prototype,',
	'		typeof HTMLEmbedElement !== "undefined" && HTMLEmbedElement.prototype',
	'	]) {',
	'		if (!Proto) continue;',
	'		for (const prop of ["contentWindow", "contentDocument", "getSVGDocument"]) {',
	'			if (prop in Proto) {',
	'				defineProp(Proto, prop, {',
	'					value: undefined,',
	'					writable: false,',
	'					configurable: false',
	'				});',
	'			}',
	'		}',
	'	}',
	'	if (typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function" && typeof Worker === "function") {',
	'		const RawWorker = Worker;',
	'		const RawBlob = Blob;',
	'		const origCreateObjectURL = URL.createObjectURL.bind(URL);',
	'		const origRevokeObjectURL = typeof URL.revokeObjectURL === "function" ? URL.revokeObjectURL.bind(URL) : undefined;',
	'		const blobMap = new Map();',
	'		const mapSet = Map.prototype.set.bind(blobMap);',
	'		const mapGet = Map.prototype.get.bind(blobMap);',
	'		const mapDelete = Map.prototype.delete.bind(blobMap);',
	'		const workerNames = names.concat(["RTCRtpScriptTransformer", "RTCTransformEvent", "onrtctransform"]);',
	'		const workerBootstrap = "(() => { const dp = Object.defineProperty; for (const k of " + JSON.stringify(workerNames) + ") { try { dp(self, k, { value: undefined, writable: false, configurable: false }); } catch {} } })();\\n";',
	'		defineProp(URL, "createObjectURL", {',
	'			value: function (obj) {',
	'				const url = origCreateObjectURL(obj);',
	'				if (obj instanceof RawBlob) mapSet(url, obj);',
	'				return url;',
	'			},',
	'			writable: false,',
	'			configurable: false',
	'		});',
	'		if (origRevokeObjectURL) {',
	'			defineProp(URL, "revokeObjectURL", {',
	'				value: function (url) {',
	'					mapDelete(String(url));',
	'					return origRevokeObjectURL(url);',
	'				},',
	'				writable: false,',
	'				configurable: false',
	'			});',
	'		}',
	'		defineProp(window, "Worker", {',
	'			value: new Proxy(RawWorker, {',
	'				construct(target, args, newTarget) {',
	'					const [scriptURL, options] = args;',
	'					const origBlob = mapGet(String(scriptURL));',
	'					if (origBlob) {',
	'						const wrapped = new RawBlob([workerBootstrap, origBlob], { type: origBlob.type || "text/javascript" });',
	'						const wrappedUrl = origCreateObjectURL(wrapped);',
	'						const w = construct(target, [wrappedUrl, options], newTarget);',
	'						if (origRevokeObjectURL) origRevokeObjectURL(wrappedUrl);',
	'						return w;',
	'					}',
	'					return construct(target, args, newTarget);',
	'				}',
	'			}),',
	'			writable: false,',
	'			configurable: false',
	'		});',
	'	}',
	'	if (typeof MutationObserver === "function") {',
	'		const obs = new MutationObserver((records) => {',
	'			for (let i = 0; i < records.length; i++) {',
	'				const added = records[i].addedNodes;',
	'				for (let j = 0; j < added.length; j++) {',
	'					sweepNode(added[j]);',
	'				}',
	'			}',
	'			lockChildWindows();',
	'		});',
	'		obs.observe(document.documentElement, { childList: true, subtree: true });',
	'	}',
	'})();'
].join('\n');

export const SANDBOX_WEBRTC_GUARD_CSP_HASH = `'sha256-xW71mjkG7TBEi+uYqw+rHILQAZR+RNQM9Ba7BL8jUTc='`;

/**
 * The default locked-down CSP. Opaque-origin frame, so `'self'` matches
 * nothing — `script-src` names the concrete bundle origin. `connect-src 'none'`
 * + remote-free `img-src` close network egress so author code can compute and
 * render but cannot exfiltrate the data it's handed.
 */
export function buildDefaultSandboxCsp(origin: string): string {
	return [
		`default-src 'none'`,
		`script-src ${origin} 'unsafe-eval' ${SANDBOX_WEBRTC_GUARD_CSP_HASH}`,
		`style-src 'unsafe-inline'`,
		`img-src data: blob:`,
		`font-src ${origin} data:`,
		`connect-src 'none'`,
		`worker-src 'none'`,
		`child-src 'none'`,
		`frame-src 'none'`,
		`base-uri 'none'`,
		`form-action 'none'`
	].join('; ');
}

export function buildSandboxSrcdoc({
	origin,
	runtimeUrl,
	instanceId,
	bodyHtml = '',
	initialBackgroundColor = 'transparent',
	csp
}: BuildSandboxSrcdocOptions): string {
	// Sanitize the bg color before interpolating into the style block. We only
	// allow simple CSS color tokens: hex (#rgb/#rrggbb/#rrggbbaa), rgb(a),
	// hsl(a), CSS color names, or 'transparent'. Anything else falls back to
	// 'transparent' rather than embedding raw input into the document.
	const safeBg = /^(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]+\)|transparent|[a-z]+)$/i.test(
		initialBackgroundColor
	)
		? initialBackgroundColor
		: 'transparent';
	const safeInstanceId =
		typeof instanceId === 'string' && /^[A-Za-z0-9_.:-]+$/.test(instanceId) ? instanceId : '';
	const instanceIdAttr = safeInstanceId ? ` data-instance-id="${safeInstanceId}"` : '';
	const resolvedCsp = csp ?? buildDefaultSandboxCsp(origin);
	const postGuardCspMeta =
		csp === undefined
			? `\n<meta http-equiv="Content-Security-Policy" content="script-src ${origin} 'unsafe-eval'" />`
			: '';

	return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${resolvedCsp}" />
<style>
html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; background: ${safeBg}; }
</style>
<script>${SANDBOX_WEBRTC_GUARD_SCRIPT}</script>${postGuardCspMeta}
</head>
<body${instanceIdAttr}>
${bodyHtml}
<script src="${runtimeUrl}"></script>
</body>
</html>`;
}
