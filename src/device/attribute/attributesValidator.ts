import type { TObject } from '@sinclair/typebox';
import type JsonSchemaValidator from '../../schemaValidation/JsonSchemaValidator.js';
import type JsonSchemaValidatorFactory from '../../schemaValidation/JsonSchemaValidatorFactory.js';
import type Logger from '../../logging/Logger.js';
import type { DeviceAttributes } from '../logic/deviceLogic.js';
import { logError } from '../../util/error.js';
import { pointerTo } from '../../util/jsonPointer.js';

/** What's wrong with an attribute value. `path` is its JSON pointer, e.g. `/powerChannels/1`. */
export type AttributeError = { path: string, message: string };

/**
 * Checks the attribute values of one device against their schema. Only reports what's wrong, what to do about it is up to the
 * device. Doesn't store the attributes, they're passed with each call.
 */
export default class AttributesValidator
{
    private readonly validatorFactory: JsonSchemaValidatorFactory;

    private readonly logger: Logger;

    /** The one for the last schema, as compiling a schema is expensive. */
    private validator: JsonSchemaValidator<TObject> | undefined;

    public constructor(validatorFactory: JsonSchemaValidatorFactory, logger: Logger) {
        this.validatorFactory = validatorFactory;
        this.logger = logger;
    }

    /** Everything that's wrong with `values`, empty if they match `schema`. */
    public check({ schema, values }: DeviceAttributes): AttributeError[] {
        const validator = this.getValidator(schema);

        if (validator.validate(values)) {
            return [];
        }

        const errors = validator.getValidationErrors();
        // the errors of the single choices of a `oneOf` (one per choice) only repeat the `oneOf` error
        const oneOfSchemaPaths = errors.filter(error => error.keyword === 'oneOf').map(error => `${error.schemaPath}/`);

        return errors
            .filter(error => !oneOfSchemaPaths.some(oneOfSchemaPath => error.schemaPath.startsWith(oneOfSchemaPath)))
            .map(({ instancePath, params, message = 'validation failed' }): AttributeError => {
                const additionalProperty: unknown = params.additionalProperty;
                const missingProperty: unknown = params.missingProperty;

                if (typeof additionalProperty === 'string') {
                    return { path: pointerTo(additionalProperty, instancePath), message: 'is not an attribute of the device' };
                }

                return { path: typeof missingProperty === 'string' ? pointerTo(missingProperty, instancePath) : instancePath, message };
            });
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
}
