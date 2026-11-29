import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { zodValidator } from '../form-schemas';

const validate = zodValidator(
  z.object({
    code: z.string().min(1, 'code required'),
    contact: z.object({
      phones: z.array(z.object({ number: z.string().regex(/^\d{10}$/, 'ten digits') })),
    }),
  }),
);

describe('zodValidator', () => {
  it('should name an array item field the way the form does, so its error is shown', () => {
    expect(
      validate({
        value: { code: 'A', contact: { phones: [{ number: '9876543210' }, { number: '' }] } },
      }),
    ).toEqual({ fields: { 'contact.phones[1].number': ['ten digits'] } });
  });

  it('should name top-level fields plainly and return undefined for a valid value', () => {
    expect(validate({ value: { code: '', contact: { phones: [] } } })).toEqual({
      fields: { code: ['code required'] },
    });
    expect(validate({ value: { code: 'A', contact: { phones: [] } } })).toBeUndefined();
  });
});
