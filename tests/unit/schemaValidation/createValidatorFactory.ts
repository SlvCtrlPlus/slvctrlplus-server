import { Ajv2020 } from 'ajv/dist/2020.js';
import JsonSchemaValidatorFactory from '../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import { registerAttributeSchemaKeywords } from '../../../src/device/attribute/attributeSchemaKeywords.js';

/** Validator factory with a real Ajv, configured like the app's, so device data is really validated. */
export function createValidatorFactory(): JsonSchemaValidatorFactory {
    const ajv = new Ajv2020({ allErrors: true, strict: true });
    registerAttributeSchemaKeywords(ajv);

    return new JsonSchemaValidatorFactory(ajv);
}
