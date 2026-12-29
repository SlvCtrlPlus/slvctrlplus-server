import { describe, expect, it } from 'vitest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { Type } from '@sinclair/typebox';
import JsonSchemaValidator from '../../../src/schemaValidation/JsonSchemaValidator.js';

describe('JsonSchemaValidator', () => {
    it('removes its compiled schema from the ajv cache on dispose', () => {
        const ajv = new Ajv2020({ allErrors: true, strict: true });
        const schema = Type.Object({ level: Type.Integer() });
        const cachedValidateFunction = ajv.compile(schema);

        const validator = new JsonSchemaValidator(ajv, schema);
        expect(ajv.compile(schema)).toBe(cachedValidateFunction);

        validator.dispose();

        expect(ajv.compile(schema)).not.toBe(cachedValidateFunction);
    });
});
