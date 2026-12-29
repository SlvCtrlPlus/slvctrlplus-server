import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
    zc95ActivePatternSchema,
    zc95AttributesSchema,
    zc95AttributesSchemaWithPowerLimits,
} from '../../../../../src/device/protocol/zc95/zc95AttributesSchema.js';
import type { Zc95AttributesSchema, Zc95StartedAttributesSchema } from '../../../../../src/device/protocol/zc95/zc95AttributesSchema.js';
import { registerAttributeSchemaKeywords } from '../../../../../src/device/attribute/attributeSchemaKeywords.js';
import JsonSchemaValidatorFactory from '../../../../../src/schemaValidation/JsonSchemaValidatorFactory.js';

describe('zc95AttributesSchema', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    registerAttributeSchemaKeywords(ajv);

    const jsonSchemaValidatorFactory = new JsonSchemaValidatorFactory(ajv);

    const minMaxMenuItem = {
        Id: 1,
        Title: 'Pulse Width',
        Group: 0,
        Type: 'MIN_MAX' as const,
        Default: 150,
        Min: 20,
        Max: 2000,
        IncrementStep: 10,
        UoM: 'us',
    };

    const multiChoiceMenuItem = {
        Id: 2,
        Title: 'Waveform',
        Group: 1,
        Type: 'MULTI_CHOICE' as const,
        Default: 0,
        Choices: [
            { Id: 0, Name: 'Sine' },
            { Id: 1, Name: 'Square' },
        ],
    };

    const activePattern = zc95ActivePatternSchema([
        { Type: 'PatternDetail', Id: 0, Name: 'Waves' },
        { Type: 'PatternDetail', Id: 1, Name: 'Pulse' },
    ]);

    const buildStoppedSchema = () => zc95AttributesSchema({ activePattern, patternStarted: false });

    const buildStartedSchema = () => zc95AttributesSchema({
        activePattern,
        patternStarted: true,
        patternMenuItems: [minMaxMenuItem, multiChoiceMenuItem],
        powerLimits: undefined,
    });

    const isStartedSchema = (schema: Zc95AttributesSchema): schema is Zc95StartedAttributesSchema => 'patternAttributes' in schema.properties;

    const buildSchema = () => {
        const started = buildStartedSchema();
        if (!isStartedSchema(started)) throw new Error('started schema expected');
        return zc95AttributesSchemaWithPowerLimits(started, { 1: 85, 2: 85, 3: 85, 4: 85 });
    };

    it('produces one object schema per state', () => {
        expect(Object.keys(buildStoppedSchema().properties)).toStrictEqual(['activePattern', 'patternStarted']);
        expect(Object.keys(buildStartedSchema().properties)).toStrictEqual(['activePattern', 'patternStarted', 'patternAttributes']);
        expect(Object.keys(buildSchema().properties)).toStrictEqual(['activePattern', 'patternStarted', 'patternAttributes', 'powerChannels']);
    });

    it('makes patternStarted a boolean in every state', () => {
        expect(buildStoppedSchema().properties.patternStarted).toMatchObject({ type: 'boolean' });
        expect(buildStartedSchema().properties.patternStarted).toMatchObject({ type: 'boolean' });
    });

    it('maps a MIN_MAX menu item to a range-shaped property nested in patternAttributes', () => {
        expect(buildStartedSchema().properties).toMatchObject({
            patternAttributes: {
                properties: {
                    1: {
                        type: 'integer',
                        'x-label': 'Pulse Width',
                        'x-group': 0,
                        'x-uom': 'µs',
                        minimum: 20,
                        maximum: 2000,
                        'x-increment-step': 10,
                        default: 150,
                    },
                },
            },
        });
    });

    it('maps a MULTI_CHOICE menu item to a labeled-enum shaped property nested in patternAttributes', () => {
        expect(buildStartedSchema().properties).toMatchObject({
            patternAttributes: {
                properties: {
                    2: {
                        type: 'integer',
                        'x-label': 'Waveform',
                        'x-group': 1,
                        default: 0,
                        oneOf: [
                            { const: 0, 'x-label': 'Sine' },
                            { const: 1, 'x-label': 'Square' },
                        ],
                    },
                },
            },
        });
    });

    it('maps the pattern list to the activePattern choices', () => {
        expect(activePattern).toMatchObject({
            oneOf: [
                { const: 0, 'x-label': 'Waves' },
                { const: 1, 'x-label': 'Pulse' },
            ],
        });
        expect(buildStoppedSchema().properties.activePattern).toBe(activePattern);
        expect(buildStartedSchema().properties.activePattern).toBe(activePattern);
    });

    it('maps power limits to bounded range properties nested in powerChannels', () => {
        expect(buildSchema().properties).toMatchObject({
            powerChannels: {
                properties: {
                    1: { type: 'integer', minimum: 0, maximum: 85 },
                    4: { type: 'integer', minimum: 0, maximum: 85 },
                },
            },
        });
    });

    it('validates a started value object that satisfies all bounds and choices', () => {
        const validator = jsonSchemaValidatorFactory.create(buildSchema());

        const isValid = validator.validate({
            activePattern: 1,
            patternStarted: true,
            powerChannels: { 1: 40, 2: 0, 3: 0, 4: 0 },
            patternAttributes: { 1: 150, 2: 1 },
        });

        expect(isValid).toBe(true);
    });

    it('validates a stopped value object', () => {
        const validator = jsonSchemaValidatorFactory.create(buildStoppedSchema());

        const isValid = validator.validate({
            activePattern: 0,
            patternStarted: false,
        });

        expect(isValid).toBe(true);
    });

    it('rejects a value exceeding the range maximum', () => {
        const validator = jsonSchemaValidatorFactory.create(buildSchema());

        const isValid = validator.validate({
            activePattern: 0,
            patternStarted: true,
            powerChannels: { 1: 999, 2: 0, 3: 0, 4: 0 },
            patternAttributes: { 1: 150, 2: 0 },
        });

        expect(isValid).toBe(false);
    });

    it('rejects a value that is not one of the labeled choices', () => {
        const validator = jsonSchemaValidatorFactory.create(buildSchema());

        const isValid = validator.validate({
            activePattern: 0,
            patternStarted: true,
            powerChannels: { 1: 0, 2: 0, 3: 0, 4: 0 },
            patternAttributes: { 1: 150, 2: 7 },
        });

        expect(isValid).toBe(false);
    });

    it('rejects unknown properties in the top-level object', () => {
        const validator = jsonSchemaValidatorFactory.create(buildStoppedSchema());

        const isValid = validator.validate({
            activePattern: 0,
            patternStarted: false,
            somethingUnexpected: true,
        });

        expect(isValid).toBe(false);
    });

    it('throws under ajv strict mode if the x-* annotation keywords are not registered', () => {
        const strictAjv = new Ajv2020({ allErrors: true, strict: true });
        const strictFactory = new JsonSchemaValidatorFactory(strictAjv);

        expect(() => strictFactory.create(buildSchema())).toThrow();
    });
});
