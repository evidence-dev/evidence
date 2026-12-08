import type { Tag } from '@markdoc/markdoc';

/**
 * Source-location id for a tag: `[file::]line-character`. Identical on server
 * and client and stable across re-renders, unlike the runtime `tag.id`
 * counter. Partials parse with their own coordinates, so the partial file
 * path is prefixed to keep ids unique across the document. Synthetic tags
 * (Markdoc-injected `row` / `conditional`) have no location and yield `null`.
 */
export function sourceComponentId(tag: Pick<Tag, 'location'>): string | null {
	if (!tag.location?.start) return null;
	const { line, character = 0 } = tag.location.start;
	const file = tag.location.file;
	return file ? `${file}::${line}-${character}` : `${line}-${character}`;
}

/** The id components and models share: the source-location id, else the runtime tag id. */
export function stableComponentId(tag: Pick<Tag, 'location' | 'id'>): string {
	return sourceComponentId(tag) ?? tag.id;
}
