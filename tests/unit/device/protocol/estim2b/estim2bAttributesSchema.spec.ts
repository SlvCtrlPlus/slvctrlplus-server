import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { estim2bAttributesSchema, getPulseConfigForMode } from '../../../../../src/device/protocol/estim2b/estim2bAttributesSchema.js';
import { EStim2bMode } from '../../../../../src/device/protocol/estim2b/estim2bProtocol.js';
import { registerAttributeSchemaKeywords } from '../../../../../src/device/attribute/attributeSchemaKeywords.js';
import JsonSchemaValidatorFactory from '../../../../../src/schemaValidation/JsonSchemaValidatorFactory.js';

describe('estim2bAttributesSchema', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    registerAttributeSchemaKeywords(ajv);

    const jsonSchemaValidatorFactory = new JsonSchemaValidatorFactory(ajv);

    const baseData = {
        mode: EStim2bMode.continuous,
        channelALevel: 10,
        channelBLevel: 20,
        pulseFrequency: 50,
        channelsJoined: false,
        highPowerMode: false,
        batteryStatus: 'full',
    };

    it('accepts pulsePwm in a mode with PWM', () => {
        const validator = jsonSchemaValidatorFactory.create(estim2bAttributesSchema(getPulseConfigForMode(EStim2bMode.pulse)));

        expect(validator.validate({ ...baseData, mode: EStim2bMode.pulse, pulsePwm: 50 })).toBe(true);
    });

    it('rejects pulsePwm in a mode without PWM', () => {
        const validator = jsonSchemaValidatorFactory.create(estim2bAttributesSchema(getPulseConfigForMode(EStim2bMode.continuous)));

        expect(validator.validate({ ...baseData, pulsePwm: 50 })).toBe(false);
    });

    it('rejects unknown properties', () => {
        const validator = jsonSchemaValidatorFactory.create(estim2bAttributesSchema(getPulseConfigForMode(EStim2bMode.pulse)));

        expect(validator.validate({ ...baseData, mode: EStim2bMode.pulse, pulsePwm: 50, somethingUnexpected: true })).toBe(false);
    });
});
