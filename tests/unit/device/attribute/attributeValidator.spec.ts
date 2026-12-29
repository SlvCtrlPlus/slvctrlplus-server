import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import AttributeValidator from '../../../../src/device/attribute/attributeValidator.js';
import { listProperty, readOnlyProperty } from '../../../../src/device/attribute/attributeSchema.js';
import type JsonSchemaValidator from '../../../../src/schemaValidation/JsonSchemaValidator.js';
import type Logger from '../../../../src/logging/Logger.js';
import { createValidatorFactory } from '../../schemaValidation/createValidatorFactory.js';

describe('AttributeValidator', () => {
    /** `validators` are all schema validators created so far, in order. */
    function createAttributeValidator(): { validator: AttributeValidator, validators: JsonSchemaValidator<TSchema>[], logger: MockProxy<Logger> } {
        const validatorFactory = createValidatorFactory();
        const validators: JsonSchemaValidator<TSchema>[] = [];
        const create = validatorFactory.create.bind(validatorFactory);
        vi.spyOn(validatorFactory, 'create').mockImplementation((schema) => {
            const created = create(schema);
            vi.spyOn(created, 'dispose');
            validators.push(created);

            return created;
        });
        const logger = mock<Logger>();

        return { validator: new AttributeValidator(validatorFactory, logger), validators, logger };
    }

    describe('check', () => {
        const schema = Type.Object({
            level: Type.Integer({ minimum: 0, maximum: 10 }),
            battery: readOnlyProperty(Type.Integer()),
            mode: listProperty(Type.Integer(), { choices: [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }] }),
            group: Type.Object({
                level: Type.Integer({ maximum: 10 }),
                battery: readOnlyProperty(Type.Integer()),
            }, { additionalProperties: false }),
        }, { additionalProperties: false });
        const values = { level: 1, battery: 50, mode: 1, group: { level: 1, battery: 50 } };

        it.each([
            { key: 'level', value: 10 },
            { key: 'mode', value: 2 },
            // merged onto the stored value
            { key: 'group', value: { level: 2 } },
        ])('accepts $key: $value', ({ key, value }) => {
            expect(createAttributeValidator().validator.check({ schema, values }, key, value)).toStrictEqual([]);
        });

        it.each([
            { key: 'level', value: 11, path: '/level', message: 'must be <= 10' },
            { key: 'level', value: 'high', path: '/level', message: 'must be integer' },
            { key: 'battery', value: 10, path: '/battery', message: 'must not be written (read-only)' },
            { key: 'unknown', value: 1, path: '/unknown', message: 'is not an attribute of the device' },
            // has every object
            { key: 'toString', value: 1, path: '/toString', message: 'is not an attribute of the device' },
            // one error, not one per choice
            { key: 'mode', value: 3, path: '/mode', message: 'must match exactly one schema in oneOf' },
            { key: 'group', value: { level: 11 }, path: '/group/level', message: 'must be <= 10' },
            { key: 'group', value: { battery: 10 }, path: '/group/battery', message: 'must not be written (read-only)' },
            { key: 'group', value: { unknown: 1 }, path: '/group/unknown', message: 'is not an attribute of the device' },
        ])('rejects $key: $value with the path of the wrong value', ({ key, value, path, message }) => {
            expect(createAttributeValidator().validator.check({ schema, values }, key, value)).toStrictEqual([{ path, reason: 'invalid', message }]);
        });

        it('accepts a value although other stored values do not match the schema', () => {
            const { validator } = createAttributeValidator();

            expect(validator.check({ schema, values: { ...values, level: 50 } }, 'mode', 2)).toStrictEqual([]);
            expect(validator.check({ schema, values: { ...values, group: { level: 1, battery: 'full' } } }, 'group', { level: 2 })).toStrictEqual([]);
        });

        it('does not report a nested value missing in the stored values', () => {
            const { validator } = createAttributeValidator();

            expect(validator.check({ schema, values: { ...values, group: {} } }, 'group', { level: 2 })).toStrictEqual([]);
        });
    });

    describe('schema changes', () => {
        const schema = Type.Object({ mode: Type.Integer() }, { additionalProperties: false });
        const otherSchema = Type.Object({ mode: Type.Integer(), pwm: Type.Integer({ maximum: 100 }) }, { additionalProperties: false });
        const values = { mode: 1 };

        it('checks against the schema passed, and disposes the validator of the previous one', () => {
            const { validator, validators } = createAttributeValidator();
            validator.check({ schema, values }, 'mode', 2);

            expect(validator.check({ schema: otherSchema, values }, 'pwm', 101)).toHaveLength(1);
            expect(validators).toHaveLength(2);
            expect(validators[0]?.dispose).toHaveBeenCalledOnce();
            expect(validators[1]?.dispose).not.toHaveBeenCalled();
        });

        it('keeps its validator when the schema is equal by content', () => {
            const { validator, validators } = createAttributeValidator();
            validator.check({ schema, values }, 'mode', 2);

            validator.check({ schema: Type.Object({ mode: Type.Integer() }, { additionalProperties: false }), values }, 'mode', 2);

            expect(validators).toHaveLength(1);
        });

        it('keeps the previous validator and logs an error if the new schema can not be compiled', () => {
            const { validator, validators, logger } = createAttributeValidator();
            const brokenSchema = Type.Object({ mode: Type.Integer() }, { unknownKeyword: true });
            validator.check({ schema, values }, 'mode', 2);

            expect(validator.check({ schema: brokenSchema, values }, 'mode', 'fast')).toHaveLength(1);
            expect(validators[0]?.dispose).not.toHaveBeenCalled();
            expect(logger.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not switch to the new schema'), expect.any(Error));
        });

        it('throws if already the first schema can not be compiled', () => {
            const { validator } = createAttributeValidator();

            expect(() => validator.warnIfInvalid({ schema: Type.Object({}, { unknownKeyword: true }), values: {} })).toThrow('unknownKeyword');
        });
    });

    describe('warnIfInvalid', () => {
        const schema = Type.Object({ level: Type.Integer({ maximum: 10 }) });

        it('warns once until the values match the schema again', () => {
            const { validator, logger } = createAttributeValidator();

            validator.warnIfInvalid({ schema, values: { level: 11 } });
            validator.warnIfInvalid({ schema, values: { level: 11 } });
            expect(logger.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Device data does not match the schema'));

            validator.warnIfInvalid({ schema, values: { level: 1 } });
            validator.warnIfInvalid({ schema, values: { level: 11 } });
            expect(logger.warn).toHaveBeenCalledTimes(2);
        });
    });

    it('disposes its schema validator', () => {
        const { validator, validators } = createAttributeValidator();
        validator.warnIfInvalid({ schema: Type.Object({}), values: {} });

        validator.dispose();

        expect(validators[0]?.dispose).toHaveBeenCalledOnce();
    });

    it('does not affect another validator of the same schema when disposed', () => {
        const schema = Type.Object({ level: Type.Integer({ maximum: 10 }) });
        const validatorFactory = createValidatorFactory();
        const first = new AttributeValidator(validatorFactory, mock<Logger>());
        const second = new AttributeValidator(validatorFactory, mock<Logger>());
        first.check({ schema, values: {} }, 'level', 1);
        second.check({ schema, values: {} }, 'level', 1);

        first.dispose();

        expect(second.check({ schema, values: {} }, 'level', 1)).toStrictEqual([]);
        expect(second.check({ schema, values: {} }, 'level', 11)).toHaveLength(1);
    });
});
