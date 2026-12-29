import { describe, expect, it } from 'vitest';
import { Type } from '@sinclair/typebox';
import { intProperty, listProperty, readOnlyErrors, readOnlyProperty, strProperty } from '../../../../src/device/attribute/attributeSchema.js';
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

describe('readOnlyErrors', () => {
    const schema = Type.Object({
        level: Type.Integer(),
        battery: readOnlyProperty(Type.Integer()),
        group: Type.Object({ level: Type.Integer(), battery: readOnlyProperty(Type.Integer()) }),
    });

    it('reports read-only values, also nested ones', () => {
        const values = { level: 1, battery: 50, group: { level: 1, battery: 50 } };

        expect(readOnlyErrors({ schema, values })).toStrictEqual([
            { path: '/battery', message: 'must not be written (read-only)' },
            { path: '/group/battery', message: 'must not be written (read-only)' },
        ]);
    });

    it('ignores unknown and undefined values', () => {
        const values = { toString: 1, unknown: 1, battery: undefined, group: { battery: undefined } };

        expect(readOnlyErrors({ schema, values })).toStrictEqual([]);
    });
});
