import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { DEFAULT_THEME } from '../../constants/default-theme';
import { themeOverridesSchema } from '../../types/theme';
import { parse, validate } from '../Renderer/MarkdocProcessor/process-markdoc';
import type { ValidationContext } from './types';
import { validateThemeFrontmatter } from './validateThemeFrontmatter';

const newStructure = { useRelativeResolution: true } as unknown as ValidationContext;

/** `[1-based page line, message]`, counting the opening `---` as line 1. */
function problems(frontmatter: string): [number, string][] {
	return validateThemeFrontmatter(frontmatter, newStructure).map((e) => [
		e.location!.start.line + 1,
		e.error.message
	]);
}

const themeProblems = (theme: unknown) => problems(yaml.dump({ theme }));

const UNQUOTED =
	'Color values must be quoted hex strings, e.g. "#f22e2e" (an unquoted # starts a YAML comment)';

describe('validateThemeFrontmatter', () => {
	it('fails page validation on the unquoted colors from EVI-4120', () => {
		const page = `---
theme:
  colors:
    cardLayoutBackground:
      light: #f22e2e
      dark: #f22e2e
---

# Usage
`;
		const context = { ...newStructure, basePath: 'pages/component-usage' };
		const errors = validate(parse(page, context), context);
		expect(errors.map((e) => [e.error.level, e.location!.start.line + 1, e.error.message])).toEqual(
			[
				['error', 5, UNQUOTED],
				['error', 6, UNQUOTED]
			]
		);

		const quoted = page.replaceAll('#f22e2e', '"#f22e2e"');
		expect(validate(parse(quoted, context), context)).toEqual([]);
	});

	it('rejects unquoted colors in lists, on the item itself', () => {
		expect(
			problems(`theme:
  colorPalettes:
    default:
      light:
        - "#154886"
        - #45a1bf
      dark:
      - #154886`)
		).toEqual([
			[7, UNQUOTED],
			[9, UNQUOTED]
		]);
	});

	it('explains quoted values that are not 6-digit hex colors', () => {
		expect(problems('theme:\n  colors:\n    base:\n      light: "#fff"\n      dark: navy')).toEqual(
			[
				[5, 'Colors must be 6-digit hex strings, e.g. "#f22e2e" (got "#fff")'],
				[6, 'Colors must be 6-digit hex strings, e.g. "#f22e2e" (got "navy")']
			]
		);
		expect(problems('theme:\n  colors:\n    base:\n      light: 112233')).toEqual([
			[5, 'Color values must be quoted hex strings, e.g. "#f22e2e"']
		]);
	});

	it('flags unknown keys at every level and lists the valid ones', () => {
		const result = problems(`theme:
  color: {}
  colors:
    cardBackground: "#ffffff"
    base:
      lite: "#ffffff"`);
		expect(result.map(([line]) => line)).toEqual([3, 5, 7]);
		expect(result[0][1]).toContain('Unknown key "color" in theme. Valid keys: colors,');
		expect(result[1][1]).toContain('Unknown key "cardBackground" in theme.colors.');
		expect(result[2][1]).toBe('Unknown key "lite" in theme.colors.base. Valid keys: light, dark');
	});

	it('flags the wrong shape', () => {
		expect(problems('theme: dark')[0][1]).toContain('theme must be a block with keys: colors,');
		expect(problems('theme:\n  colors:\n    base: "#ffffff"')).toEqual([
			[4, 'theme.colors.base must be a block with keys: light, dark']
		]);
		expect(problems('theme:\n  colors:')[0][1]).toContain('theme.colors is empty.');
	});

	it('rejects blank fields but accepts a written-out null to inherit', () => {
		const blank = problems(`theme:
  radius:
  colors:
    base:
    card:
      light:`);
		expect(blank).toEqual([
			[3, 'theme.radius is empty. Set a value or remove it'],
			[5, 'theme.colors.base is empty. Set one of: light, dark'],
			[7, UNQUOTED]
		]);
		expect(problems('theme:')[0][1]).toContain('theme is empty.');
		expect(problems('theme:\n  radius: null\n  depth: ~\n  colors:\n    base: null')).toEqual([]);
		expect(problems('theme:\n  colors:\n    base:\n      light: null')).toEqual([[5, UNQUOTED]]);
	});

	it('reports bad values as errors and unknown keys as warnings', () => {
		const levels = validateThemeFrontmatter(
			'theme:\n  radius: big\n  shadow: 1\n  colors:\n    base:\n      light: 1e4af',
			newStructure
		).map((e) => e.error.level);
		expect(levels).toEqual(['error', 'warning', 'error']);
	});

	it('treats a number as an error where a color belongs, but only warns about a non-text key', () => {
		const results = validateThemeFrontmatter(
			'theme:\n  123: 1\n  null: 1\n  radius: 0\n  colors:\n    base:\n      light: 123',
			newStructure
		).map((e) => [e.location!.start.line + 1, e.error.level, e.error.message]);
		expect(results).toEqual([
			[3, 'warning', expect.stringContaining('Unknown key "123"')],
			[4, 'warning', expect.stringContaining('Unknown key "null"')],
			[8, 'error', expect.stringContaining('quoted hex strings')]
		]);
	});

	it('flags invalid non-color settings', () => {
		const result = problems('theme:\n  radius: big\n  depth: deep\n  baseFontSize: 14');
		expect(result.map(([line]) => line)).toEqual([3, 4, 5]);
		expect(result[0][1]).toMatch(/^theme\.radius: must be a non-negative number/);
		expect(result[1][1]).toMatch(/^theme\.depth: .*"flat"/);
		expect(result[2][1]).toBe("theme.baseFontSize: must be a CSS length like '14px' or '0.875rem'");
	});

	it('points inline blocks at their line', () => {
		expect(problems('title: Demo\ntheme: { colors: { base: { light: "#fff" } } }')[0][0]).toBe(3);
	});

	it('accepts a complete theme, flat color lists, zero radius, and null to inherit', () => {
		expect(themeProblems(structuredClone(DEFAULT_THEME))).toEqual([]);
		expect(themeProblems({ colorPalettes: { default: ['#154886', '#45a1bf'] } })).toEqual([]);
		expect(themeProblems({ radius: 0, depth: null, colors: { base: null } })).toEqual([]);
		expect(problems('title: Demo')).toEqual([]);
	});

	it('never lets the schema drop a value without reporting it', () => {
		const full = structuredClone(DEFAULT_THEME) as Record<string, unknown>;
		const paths = leafPaths(full);
		expect(paths.length).toBeGreaterThan(20);
		for (const path of paths) {
			for (const value of ['#fff', 'nope', -1, true, [], ['#fff'], { lite: 1 }]) {
				const theme = structuredClone(full);
				setPath(theme, path, value);
				const parsed = themeOverridesSchema.safeParse(theme);
				const kept = parsed.success && getPath(parsed.data, path) !== undefined;
				const at = `${path.join('.')} = ${JSON.stringify(value)}`;
				if (!kept) expect(themeProblems(theme), at).not.toEqual([]);
			}
		}
	});

	it('stays quiet for legacy projects and unparseable YAML', () => {
		const bad = 'theme:\n  nope: 1';
		expect(validateThemeFrontmatter(bad, undefined)).toEqual([]);
		expect(problems('theme: {')).toEqual([]);
		expect(validateThemeFrontmatter(undefined, newStructure)).toEqual([]);
	});
});

function leafPaths(node: unknown, path: string[] = []): string[][] {
	if (!node || typeof node !== 'object' || Array.isArray(node)) return [path];
	return Object.entries(node).flatMap(([key, child]) => leafPaths(child, [...path, key]));
}

function getPath(root: unknown, path: string[]): unknown {
	return path.reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], root);
}

function setPath(root: Record<string, unknown>, path: string[], value: unknown) {
	(getPath(root, path.slice(0, -1)) as Record<string, unknown>)[path[path.length - 1]] = value;
}
