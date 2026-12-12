import { describe, expect, it } from 'vitest';
import {
	CROSS_FILTER_SURFACE,
	FILTERS_SURFACE,
	HTML_EVIDENCE_SURFACE,
	MAP_EVIDENCE_SURFACE,
	MODAL_SURFACE,
	sdkMembersAt
} from './sdk-surface';
import { createEvidenceSdk } from '../tags/html/sandbox/evidence-sdk';
import { createMapEvidenceSdk } from '../tags/custom_map/sandbox/map-evidence-sdk';
import type { SandboxHost } from './runtime-bootstrap';
import { INACTIVE_CROSS_FILTER_STATE } from './cross-filter-protocol';

const host = {
	post: () => {},
	postLog: () => {},
	request: async () => ({ rows: [] })
} as unknown as SandboxHost;

const theme = {
	mode: 'light' as const,
	palette: ['#111'],
	background: '#fff',
	foreground: '#111',
	mutedForeground: '#666',
	border: '#ddd'
};

const ownKeys = (value: object) => Object.keys(value).sort();
const tableKeys = (table: object) => Object.keys(table).sort();

describe('sdk surface tables', () => {
	it('name exactly the members the html evidence object has at runtime', () => {
		const { evidence } = createEvidenceSdk(host, {
			type: 'init',
			html: '',
			variables: {},
			theme,
			filters: {},
			printing: false,
			mode: 'autosize',
			crossFilter: INACTIVE_CROSS_FILTER_STATE
		});
		expect(ownKeys(evidence)).toEqual(tableKeys(HTML_EVIDENCE_SURFACE));
		expect(ownKeys(evidence.crossFilter)).toEqual(tableKeys(CROSS_FILTER_SURFACE));
		expect(ownKeys(evidence.filters)).toEqual(tableKeys(FILTERS_SURFACE));
		expect(ownKeys(evidence.modal)).toEqual(tableKeys(MODAL_SURFACE));
	});

	it('name exactly the members the custom_map evidence object has at runtime', () => {
		const { evidence } = createMapEvidenceSdk(host, {
			type: 'init',
			userCode: '',
			provider: 'maplibre',
			variables: {},
			theme,
			filters: {},
			printing: false,
			crossFilter: INACTIVE_CROSS_FILTER_STATE
		});
		expect(ownKeys(evidence)).toEqual(tableKeys(MAP_EVIDENCE_SURFACE));
		expect(ownKeys(evidence.crossFilter)).toEqual(tableKeys(CROSS_FILTER_SURFACE));
	});

	it('resolve a namespace path and nothing else', () => {
		expect(Object.keys(sdkMembersAt('html', []) ?? {})).toContain('modal');
		expect(Object.keys(sdkMembersAt('custom_map', []) ?? {})).not.toContain('modal');
		expect(sdkMembersAt('custom_map', ['crossFilter'])).toBe(CROSS_FILTER_SURFACE);
		expect(sdkMembersAt('html', ['modal'])).toBe(MODAL_SURFACE);
		expect(sdkMembersAt('html', ['query'])).toBeUndefined();
		expect(sdkMembersAt('html', ['crossFilter', 'select'])).toBeUndefined();
		expect(sdkMembersAt('html', ['constructor'])).toBeUndefined();
	});

	it('give every member a signature that starts with its name', () => {
		for (const table of [
			HTML_EVIDENCE_SURFACE,
			MAP_EVIDENCE_SURFACE,
			CROSS_FILTER_SURFACE,
			FILTERS_SURFACE,
			MODAL_SURFACE
		]) {
			for (const [name, member] of Object.entries(table)) {
				expect(member.signature.startsWith(name)).toBe(true);
				expect(member.doc.length).toBeGreaterThan(10);
			}
		}
	});
});
