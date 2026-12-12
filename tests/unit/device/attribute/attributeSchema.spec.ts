import { describe, expect, it } from 'vitest';
import { Type } from '@sinclair/typebox';
import { intProperty, listProperty, strProperty } from '../../../../src/device/attribute/attributeSchema.js';
import { createValidatorFactory } from '../../schemaValidation/createValidatorFactory.js';

describe('listProperty', () => {
    it('lists choices with the same value once, so the value stays valid', () => {
        const property = listProperty(strProperty({ label: 'Level' }), {
            choices: [{ value: 'a', label: 'A' }, { value: 'a', label: 'A again' }, { value: 'b', label: 'B' }],
        });

        expect(property.oneOf).toStrictEqual([{ const: 'a', 'x-label': 'A' }, { const: 'b', 'x-label': 'B' }]);
        expect(createValidatorFactory().create(Type.Object({ level: property })).validate({ level: 'a' })).toBe(true);
    });

    it('leaves the property without choices as it is, as an empty oneOf is not a valid schema', () => {
        const base = intProperty({ label: 'Pattern' });
        const property = listProperty(base, { choices: [] });

        expect(property).toStrictEqual(base);
        expect(() => createValidatorFactory().create(Type.Object({ pattern: property }))).not.toThrow();
    });
});
