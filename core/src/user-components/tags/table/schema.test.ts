import { describe, expect, it } from 'vitest';
import { schema } from './schema';

const validate = (attributes: Record<string, unknown>) =>
	schema
		.validate({ attributes, children: [], location: undefined } as never, {} as never, {} as never)
		.filter(({ id }) => id !== 'filters-exist');

describe('table schema.validate', () => {
	it('accepts the infinite scroll options together', () => {
		expect(
			validate({
				data: 't',
				infinite_scroll: true,
				max_height: 600,
				freeze_total_row: false,
				freeze_subtotal_rows: false
			})
		).toEqual([]);
	});

	it.each(['max_height', 'freeze_total_row', 'freeze_subtotal_rows'])(
		'warns that %s does nothing without infinite_scroll',
		(name) => {
			const value = name === 'max_height' ? 600 : true;
			const issues = validate({ data: 't', [name]: value });
			expect(issues).toHaveLength(1);
			expect(issues[0]).toMatchObject({ id: 'requires-infinite-scroll', level: 'warning' });
			expect(issues[0].message).toContain(name);
		}
	);

	it('rejects a height too small to show rows under a header', () => {
		expect(validate({ data: 't', infinite_scroll: true, max_height: 20 })).toHaveLength(1);
	});
});
