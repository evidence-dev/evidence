export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export function parseRecord(raw: string): JsonValue | undefined {
	try {
		return JSON.parse(raw) as JsonValue;
	} catch {
		return undefined;
	}
}

export function createHighlighter(highlights: readonly string[]) {
	const literals = new Set(highlights.filter(Boolean));
	const alternatives = [...literals]
		.sort((a, b) => b.length - a.length)
		.map((literal) => literal.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'));
	const pattern = alternatives.length ? new RegExp('(' + alternatives.join('|') + ')', 'gu') : null;

	return (text: string) =>
		(pattern ? text.split(pattern) : [text]).map((text) => ({ text, highlighted: literals.has(text) }));
}
