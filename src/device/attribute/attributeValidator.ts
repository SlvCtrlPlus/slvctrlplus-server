import { TypeGuard } from '@sinclair/typebox';
import type { TObject, TSchema } from '@sinclair/typebox';
import type JsonSchemaValidator from '../../schemaValidation/JsonSchemaValidator.js';
import type JsonSchemaValidatorFactory from '../../schemaValidation/JsonSchemaValidatorFactory.js';
import type Logger from '../../logging/Logger.js';
import type { DeviceAttributes } from '../logic/deviceLogic.js';
import type { DeviceUpdateError } from '../device.js';
import { logError } from '../../util/error.js';
import { deepMerge } from '../../util/objects.js';

/** Checks attribute values of one device against its schema. Doesn't store the attributes, they're passed with each call. */
export default class AttributeValidator
{
    private readonly validatorFactory: JsonSchemaValidatorFactory;

    private readonly logger: Logger;

    /** The one for the last schema, as compiling a schema is expensive. */
    private validator: JsonSchemaValidator<TObject> | undefined;

    /** The last warning about values not matching the schema, so it's logged once and not on every refresh. */
    private lastWarning: string | undefined;

    public constructor(validatorFactory: JsonSchemaValidatorFactory, logger: Logger) {
        this.validatorFactory = validatorFactory;
        this.logger = logger;
    }

    /** Errors of `value`, sent by a client for attribute `key`; empty if it can be sent to the device. */
    public check(attributes: DeviceAttributes, key: string, value: unknown): DeviceUpdateError[] {
        const path = `/${key}`;
        const { schema, values } = attributes;
        const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;

        if (property === undefined) {
            return [{ path, reason: 'invalid', message: 'is not an attribute of the device' }];
        }

        const readOnlyPaths = AttributeValidator.findReadOnlyPaths(property, value, path);

        if (readOnlyPaths.length > 0) {
            return readOnlyPaths.map(readOnlyPath => ({ path: readOnlyPath, reason: 'invalid', message: 'must not be written (read-only)' }));
        }

        const validator = this.getValidator(schema);

        if (validator.validate({ ...values, [key]: deepMerge(values[key], value) })) {
            return [];
        }

        // only errors of the sent values: stored values not matching the schema must not block the update
        const sentPaths = AttributeValidator.findValuePaths(value, path);
        const isSent = (errorPath: string): boolean => sentPaths.some(sentPath =>
            errorPath === sentPath || errorPath.startsWith(`${sentPath}/`) || sentPath.startsWith(`${errorPath}/`));

        const errors = validator.getValidationErrors();
        // the errors of the single choices of a `oneOf` (one per choice) only repeat the `oneOf` error
        const oneOfSchemaPaths = errors.filter(error => error.keyword === 'oneOf').map(error => `${error.schemaPath}/`);

        return errors.flatMap((error): DeviceUpdateError[] => {
            if (oneOfSchemaPaths.some(oneOfSchemaPath => error.schemaPath.startsWith(oneOfSchemaPath))) {
                return [];
            }

            const additionalProperty: unknown = error.params.additionalProperty;
            const missingProperty: unknown = error.params.missingProperty;
            const nestedProperty = typeof additionalProperty === 'string' ? additionalProperty : missingProperty;
            const errorPath = typeof nestedProperty === 'string' ? `${error.instancePath}/${nestedProperty}` : error.instancePath;

            if (!isSent(errorPath)) {
                return [];
            }

            return typeof additionalProperty === 'string'
                ? [{ path: errorPath, reason: 'invalid', message: 'is not an attribute of the device' }]
                : [{ path: error.instancePath, reason: 'invalid', message: error.message ?? 'validation failed' }];
        });
    }

    /** The values are what the device reported, so they're used also if they don't match the schema: only a warning. */
    public warnIfInvalid({ schema, values }: DeviceAttributes): void {
        const validator = this.getValidator(schema);
        const warning = validator.validate(values) ? undefined : validator.getValidationErrorsAsText();

        if (undefined !== warning && warning !== this.lastWarning) {
            this.logger.warn(`Device data does not match the schema: ${warning}`);
        }

        this.lastWarning = warning;
    }

    public dispose(): void {
        this.validator?.dispose();
        this.validator = undefined;
    }

    /**
     * The validator for `schema`, a new one only if the schema changed by content. If it can't be created, it's the previous one.
     * @throws if there is no previous one either
     */
    private getValidator(schema: TObject): JsonSchemaValidator<TObject> {
        const previous = this.validator;

        if (true === previous?.isFor(schema)) {
            return previous;
        }

        try {
            this.validator = this.validatorFactory.create(schema);
        } catch (e: unknown) {
            if (undefined === previous) {
                throw e;
            }

            logError(this.logger, 'Could not switch to the new schema, still checking updates against the previous one', e);

            return previous;
        }

        previous?.dispose();

        return this.validator;
    }

    /** JSON pointers of all values in `value`, objects are followed down to their values. */
    private static findValuePaths(value: unknown, path: string): string[] {
        if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).length === 0) {
            return [path];
        }

        return Object.entries(value).flatMap(([key, nestedValue]) => AttributeValidator.findValuePaths(nestedValue, `${path}/${key}`));
    }

    /** JSON pointers of all values in `value` the schema marks `readOnly`. */
    private static findReadOnlyPaths(schema: TSchema, value: unknown, path: string): string[] {
        if (schema.readOnly === true) {
            return [path];
        }

        if (!TypeGuard.IsObject(schema) || typeof value !== 'object' || value === null || Array.isArray(value)) {
            return [];
        }

        return Object.entries(value).flatMap(([key, nestedValue]) => {
            const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;

            return undefined === property || undefined === nestedValue
                ? []
                : AttributeValidator.findReadOnlyPaths(property, nestedValue, `${path}/${key}`);
        });
    }
}
