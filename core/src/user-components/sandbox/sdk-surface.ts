/**
 * The `evidence` API of sandboxed blocks, as a table: one entry per member, with the
 * signature and the one-line doc an editor completion shows. `satisfies Record<keyof …>`
 * ties each table to the interface it describes, so a member added to, renamed in or
 * removed from the SDK fails type-checking here until the table follows.
 */
import type {
	EvidenceApi,
	EvidenceFilters,
	EvidenceModal
} from '../tags/html/sandbox/evidence-sdk';
import type { EvidenceMapApi } from '../tags/custom_map/sandbox/map-evidence-sdk';
import type { EvidenceCrossFilter } from './cross-filter-sdk';

export type SdkMemberKind = 'method' | 'property' | 'namespace';

export type SdkMember = {
	kind: SdkMemberKind;
	/** As it reads in a completion: `select(values, { multi })` or `anySelection: boolean`. */
	signature: string;
	doc: string;
};

export type SdkSurface = Readonly<Record<string, SdkMember>>;

/** Tags whose body runs against the `evidence` API. */
export type SandboxSdkTag = 'html' | 'custom_map';

export const CROSS_FILTER_SURFACE = {
	select: {
		kind: 'method',
		signature: 'select(values, { multi })',
		doc: 'Select the mark with these values on the block’s cross_filter_columns; other keys are ignored, so pass the whole row. Replaces the selection, or toggles the mark with { multi: true }.'
	},
	selectRange: {
		kind: 'method',
		signature: 'selectRange(column, from, to, { exclusiveEnd })',
		doc: 'Select a span on one of the block’s columns, as a brush does.'
	},
	clear: { kind: 'method', signature: 'clear()', doc: 'Clear the block’s selection.' },
	isSelected: {
		kind: 'method',
		signature: 'isSelected(values): boolean',
		doc: 'Whether a mark with these values is inside the selection the block highlights.'
	},
	isDimmed: {
		kind: 'method',
		signature: 'isDimmed(values): boolean',
		doc: 'Whether a mark with these values should fade: a selection the block highlights exists and the mark is outside it.'
	},
	anySelection: {
		kind: 'property',
		signature: 'anySelection: boolean',
		doc: 'Whether anything is selected on the page, including selections that filter this block’s queries.'
	},
	selections: {
		kind: 'property',
		signature: 'selections: CrossFilterSelection[]',
		doc: 'The selections the block highlights: those on fields it shows.'
	},
	columns: {
		kind: 'property',
		signature: 'columns: string[]',
		doc: 'The block’s cross_filter_columns.'
	},
	active: {
		kind: 'property',
		signature: 'active: boolean',
		doc: 'Whether cross-filtering is on for this block.'
	},
	subscribe: {
		kind: 'method',
		signature: 'subscribe(callback): unsubscribe',
		doc: 'Called when the block’s own or a peer’s selection changes.'
	}
} as const satisfies Record<keyof EvidenceCrossFilter, SdkMember>;

export const FILTERS_SURFACE = {
	get: {
		kind: 'method',
		signature: 'get(): Record<string, unknown>',
		doc: 'The page filters, as an id → value copy.'
	},
	set: {
		kind: 'method',
		signature: 'set(id, value)',
		doc: 'Set a filter that already exists on the page.'
	},
	create: {
		kind: 'method',
		signature: 'create(id, value, { column })',
		doc: 'Declare a new page filter the block owns; with { column } it applies through filters="id" on other components.'
	},
	subscribe: {
		kind: 'method',
		signature: 'subscribe(callback): unsubscribe',
		doc: 'Called when a page filter changes.'
	}
} as const satisfies Record<keyof EvidenceFilters, SdkMember>;

export const MODAL_SURFACE = {
	open: {
		kind: 'method',
		signature: 'open({ title, html })',
		doc: 'Open a full-page modal over the report, rendered in its own sandbox with the same evidence API.'
	},
	close: { kind: 'method', signature: 'close()', doc: 'Close the modal this block opened.' }
} as const satisfies Record<keyof EvidenceModal, SdkMember>;

const shared = {
	query: {
		kind: 'method',
		signature: 'query(name, { crossFilter }): Promise<Row[]>',
		doc: 'Rows of a query declared on the page, narrowed by other components’ selections; { crossFilter: false } reads it unfiltered.'
	},
	variables: {
		kind: 'property',
		signature: 'variables: Record<string, unknown>',
		doc: 'Values passed on the tag with variables={ … }.'
	},
	onVariablesChange: {
		kind: 'method',
		signature: 'onVariablesChange(callback): unsubscribe',
		doc: 'Called when a value in evidence.variables changes.'
	},
	theme: {
		kind: 'property',
		signature: 'theme: { mode, palette }',
		doc: 'The resolved theme: light or dark, and the categorical palette.'
	},
	onThemeChange: {
		kind: 'method',
		signature: 'onThemeChange(callback): unsubscribe',
		doc: 'Called when the theme or mode changes.'
	},
	subscribe: {
		kind: 'method',
		signature: 'subscribe(callback): unsubscribe',
		doc: 'Called on any state change: variables, filters, cross-filter selections or theme.'
	},
	onResize: {
		kind: 'method',
		signature: 'onResize(callback): unsubscribe',
		doc: 'Called when the block’s container width changes, with { width, height }.'
	},
	filters: {
		kind: 'namespace',
		signature: 'filters',
		doc: 'Read, set and create page filters.'
	},
	crossFilter: {
		kind: 'namespace',
		signature: 'crossFilter',
		doc: 'Select marks and highlight the page cross-filter. Needs cross_filter_columns on the tag to select.'
	},
	ready: {
		kind: 'method',
		signature: 'ready()',
		doc: 'Signal the first render is done, so PDF and PNG export capture a finished frame.'
	}
} as const satisfies Record<Extract<keyof EvidenceApi, keyof EvidenceMapApi>, SdkMember>;

export const HTML_EVIDENCE_SURFACE = {
	...shared,
	pages: {
		kind: 'method',
		signature: 'pages(): Promise<PageEntry[]>',
		doc: 'The pages the viewer can open, as { title, path, project, directory }, for navigation.'
	},
	modal: {
		kind: 'namespace',
		signature: 'modal',
		doc: 'Open and close a full-page modal over the report.'
	},
	navigate: {
		kind: 'method',
		signature: 'navigate(path)',
		doc: 'Go to another page of the report, the same path as a markdown link.'
	},
	openUrl: {
		kind: 'method',
		signature: 'openUrl(url)',
		doc: 'Open an external URL in a new tab; its host must appear in the block or in linkHosts= on the tag.'
	}
} as const satisfies Record<keyof EvidenceApi, SdkMember>;

export const MAP_EVIDENCE_SURFACE = {
	...shared,
	onTeardown: {
		kind: 'method',
		signature: 'onTeardown(callback)',
		doc: 'Register cleanup, such as () => map.remove(), run before the map re-renders on an edit.'
	}
} as const satisfies Record<keyof EvidenceMapApi, SdkMember>;

const NAMESPACES: Readonly<Record<string, SdkSurface>> = {
	crossFilter: CROSS_FILTER_SURFACE,
	filters: FILTERS_SURFACE,
	modal: MODAL_SURFACE
};

/**
 * The members reachable at `evidence.<path>` in a `tag` body: `[]` is `evidence` itself,
 * `['crossFilter']` its cross-filter namespace. `undefined` when the path is not a namespace.
 */
export function sdkMembersAt(tag: SandboxSdkTag, path: readonly string[]): SdkSurface | undefined {
	const root: SdkSurface = tag === 'html' ? HTML_EVIDENCE_SURFACE : MAP_EVIDENCE_SURFACE;
	if (path.length === 0) return root;
	if (path.length !== 1) return undefined;
	const member = Object.hasOwn(root, path[0]) ? root[path[0]] : undefined;
	return member?.kind === 'namespace' ? NAMESPACES[path[0]] : undefined;
}
