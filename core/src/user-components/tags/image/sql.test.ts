import { describe, it, expect } from 'vitest';
import { sqlFixture } from '../../../test-utils/component-sql';
import { imageSql, type ImageSqlProps } from './sql';

const fixture = sqlFixture({
	modelProcessor: true,
	dropdowns: { state_dd: { value: 'Texas', column: 'state' }, img_col: undefined },
	textInputs: { min_amount: '100', no_default: undefined }
});

function sql(props: Record<string, unknown>) {
	return fixture.render(
		imageSql.queries(props as unknown as ImageSqlProps, fixture.env, undefined)
	);
}

describe('image sql', () => {
	it('issues nothing for a static image or without a column', () => {
		expect(sql({ url: 'https://example.com/a.png' })).toBe('');
		expect(sql({ data: 'csql.places' })).toBe('');
		expect(sql({ data: 'csql.places', column: '{{img_col}}' })).toBe('');
	});

	it('data-driven: plain, with every column and clause, and filtered', () => {
		expect(
			[
				sql({ data: 'csql.places', column: 'image_url' }),
				sql({
					data: 'csql.places',
					column: 'image_url',
					dark_column: 'image_url',
					description_column: 'name',
					where: 'value > {{min_amount}} and state_code != {{no_default}}',
					order: 'value desc',
					qualify: 'true',
					limit: 1
				}),
				sql({ data: 'csql.places', column: 'image_url', filters: ['state_dd'] })
			].join('\n\n')
		).toMatchInlineSnapshot(`
			"-- data
			SELECT image_url AS "image_url"
			 FROM csql.places LIMIT 1

			-- data
			SELECT image_url AS "image_url", name AS "name", value
			 FROM csql.places
			 WHERE (value > 100 and state_code != )
			 
			 
			 QUALIFY true
			 ORDER BY value desc LIMIT 1

			-- data
			SELECT image_url AS "image_url"
			 FROM csql.places
			 WHERE (state='Texas') LIMIT 1"
		`);
	});
});
