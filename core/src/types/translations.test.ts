import { describe, expect, it } from 'vitest';
import { languageCodeSchema, translationsYamlSchema } from './translations';

const LANGUAGE_CODE_MESSAGE =
	'is not a valid language code (use ISO 639-1 codes https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes)';

describe('languageCodeSchema', () => {
	it('accepts ISO 639-1 codes', () => {
		expect(languageCodeSchema.parse('en')).toBe('en');
	});

	it('rejects unknown codes with the language-code message', () => {
		const result = languageCodeSchema.safeParse('english');
		expect(result.success).toBe(false);
		expect(result.error?.issues[0].message).toBe(LANGUAGE_CODE_MESSAGE);
	});
});

describe('translationsYamlSchema', () => {
	it('parses nested maps and stringifies scalars', () => {
		const result = translationsYamlSchema.parse({ en: { a: 1, b: { c: true } }, es: { a: 'uno' } });
		expect(result).toEqual({ en: { a: '1', b: { c: 'true' } }, es: { a: 'uno' } });
	});

	it('reports an invalid language key with its path and the language-code message', () => {
		const result = translationsYamlSchema.safeParse({ en: { a: 'x' }, english: { a: 'y' } });
		expect(result.success).toBe(false);
		expect(result.error?.issues).toHaveLength(1);
		expect(result.error?.issues[0].path).toEqual(['english']);
		expect(result.error?.issues[0].message).toBe(LANGUAGE_CODE_MESSAGE);
	});
});
