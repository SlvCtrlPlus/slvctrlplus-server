import { describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import AttributesValidator from '../../../../src/device/attribute/attributesValidator.js';
import { listProperty, readOnlyProperty } from '../../../../src/device/attribute/attributeSchema.js';
import type JsonSchemaValidator from '../../../../src/schemaValidation/JsonSchemaValidator.js';
import type Logger from '../../../../src/logging/Logger.js';
import { createValidatorFactory } from '../../schemaValidation/createValidatorFactory.js';

describe('AttributesValidator', () => {
    /** `validators` are all schema validators created so far, in order. */
    function createAttributesValidator(): { validator: AttributesValidator, validators: JsonSchemaValidator<TSchema>[], logger: MockProxy<Logger> } {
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

        return { validator: new AttributesValidator(validatorFactory, logger), validators, logger };
    }

    describe('check', () => {
        const schema = Type.Object({
            level: Type.Integer({ minimum: 0, maximum: 10 }),
            battery: readOnlyProperty(Type.Integer()),
            mode: listProperty(Type.Integer(), { choices: [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }] }),
            group: Type.Object({ level: Type.Integer({ maximum: 10 }) }, { additionalProperties: false }),
        }, { additionalProperties: false });
        const values = { level: 1, battery: 50, mode: 1, group: { level: 1 } };

        it('has no errors if the values match the schema, also read-only ones', () => {
            expect(createAttributesValidator().validator.check({ schema, values })).toStrictEqual([]);
        });

        it('reports all errors with the path of the wrong value', () => {
            const wrongValues = { level: 11, battery: 'full', mode: 1, group: { level: 11, unknown: 1 }, toString: 1 };

            expect(createAttributesValidator().validator.check({ schema, values: wrongValues })).toStrictEqual(expect.arrayContaining([
                { path: '/level', message: 'must be <= 10' },
                { path: '/battery', message: 'must be integer' },
                { path: '/group/level', message: 'must be <= 10' },
                { path: '/group/unknown', message: 'is not an attribute of the device' },
                { path: '/toString', message: 'is not an attribute of the device' },
            ]));
        });

        it('reports a missing value with its path', () => {
            expect(createAttributesValidator().validator.check({ schema, values: { ...values, group: {} } }))
                .toStrictEqual([{ path: '/group/level', message: "must have required property 'level'" }]);
        });

        it('reports a value that is not one of the choices with one error', () => {
            expect(createAttributesValidator().validator.check({ schema, values: { ...values, mode: 3 } }))
                .toStrictEqual([{ path: '/mode', message: 'must match exactly one schema in oneOf' }]);
        });
    });

    describe('schema changes', () => {
        const schema = Type.Object({ mode: Type.Integer() }, { additionalProperties: false });
        const otherSchema = Type.Object({ mode: Type.Integer(), pwm: Type.Integer({ maximum: 100 }) }, { additionalProperties: false });
        const values = { mode: 1 };

        it('checks against the schema passed, and disposes the validator of the previous one', () => {
            const { validator, validators } = createAttributesValidator();
            validator.check({ schema, values });

            expect(validator.check({ schema: otherSchema, values: { mode: 1, pwm: 101 } })).toHaveLength(1);
            expect(validators).toHaveLength(2);
            expect(validators[0]?.dispose).toHaveBeenCalledOnce();
            expect(validators[1]?.dispose).not.toHaveBeenCalled();
        });

        it('keeps its validator when the schema is equal by content', () => {
            const { validator, validators } = createAttributesValidator();
            validator.check({ schema, values });

            validator.check({ schema: Type.Object({ mode: Type.Integer() }, { additionalProperties: false }), values });

            expect(validators).toHaveLength(1);
        });

        it('keeps the previous validator and logs an error if the new schema can not be compiled', () => {
            const { validator, validators, logger } = createAttributesValidator();
            const brokenSchema = Type.Object({ mode: Type.Integer() }, { unknownKeyword: true });
            validator.check({ schema, values });

            expect(validator.check({ schema: brokenSchema, values: { mode: 'fast' } })).toHaveLength(1);
            expect(validators[0]?.dispose).not.toHaveBeenCalled();
            expect(logger.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not switch to the new schema'), expect.any(Error));
        });

        it('throws if already the first schema can not be compiled', () => {
            const { validator } = createAttributesValidator();

            expect(() => validator.check({ schema: Type.Object({}, { unknownKeyword: true }), values: {} })).toThrow('unknownKeyword');
        });
    });

    it('disposes its schema validator', () => {
        const { validator, validators } = createAttributesValidator();
        validator.check({ schema: Type.Object({}), values: {} });

        validator.dispose();

        expect(validators[0]?.dispose).toHaveBeenCalledOnce();
    });

    it('does not affect another validator of the same schema when disposed', () => {
        const schema = Type.Object({ level: Type.Integer({ maximum: 10 }) });
        const validatorFactory = createValidatorFactory();
        const first = new AttributesValidator(validatorFactory, mock<Logger>());
        const second = new AttributesValidator(validatorFactory, mock<Logger>());
        first.check({ schema, values: { level: 1 } });
        second.check({ schema, values: { level: 1 } });

        first.dispose();

        expect(second.check({ schema, values: { level: 1 } })).toStrictEqual([]);
        expect(second.check({ schema, values: { level: 11 } })).toHaveLength(1);
    });
});
