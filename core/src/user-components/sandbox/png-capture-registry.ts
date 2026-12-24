/**
 * Registry connecting iframe DOM elements to their sandbox-frame PNG-capture
 * function. Used by the parent's PNG download path to find sandboxed iframes
 * embedded in the page being exported and request rasterized PNGs from each.
 *
 * Cross-origin iframes can't be captured by html-to-image directly (the
 * clone+rasterize process can't read the iframe's document because of
 * same-origin policy). The workaround is to ask the iframe to rasterize
 * itself (chart.getDataURL for echart, html-to-image-on-its-own-document
 * for the html component) and substitute the resulting PNG as an <img> in place
 * of the iframe before exporting.
 *
 * SandboxFrame components register their iframe element + capture fn on
 * mount and remove on unmount. WeakMap-keyed so a forgotten unregister
 * doesn't leak; iframe GC takes the entry with it.
 */

export type CapturePngFn = (pixelRatio: number) => Promise<string>;

const registry = new WeakMap<HTMLIFrameElement, CapturePngFn>();

export function registerSandboxFrameCapture(iframe: HTMLIFrameElement, fn: CapturePngFn): void {
	registry.set(iframe, fn);
}

export function unregisterSandboxFrameCapture(iframe: HTMLIFrameElement): void {
	registry.delete(iframe);
}

export function getSandboxFrameCapture(iframe: HTMLIFrameElement): CapturePngFn | undefined {
	return registry.get(iframe);
}

type ReparentEntry = { getFrame: () => HTMLIFrameElement | undefined; onReparent: () => void };
const reparentListeners = new Set<ReparentEntry>();
let sharedReparentObserver: MutationObserver | undefined;

export function registerSandboxFrameReparent(entry: ReparentEntry): () => void {
	if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return () => {};
	reparentListeners.add(entry);
	if (!sharedReparentObserver && document.documentElement) {
		sharedReparentObserver = new MutationObserver((records) => {
			for (const record of records) {
				if (record.removedNodes.length === 0) continue;
				for (const listener of reparentListeners) {
					const frame = listener.getFrame();
					if (!frame) continue;
					for (const removed of Array.from(record.removedNodes)) {
						if (removed === frame || removed.contains?.(frame)) {
							listener.onReparent();
							break;
						}
					}
				}
			}
		});
		sharedReparentObserver.observe(document.documentElement, { childList: true, subtree: true });
	}
	return () => {
		reparentListeners.delete(entry);
		if (reparentListeners.size === 0) {
			sharedReparentObserver?.disconnect();
			sharedReparentObserver = undefined;
		}
	};
}
