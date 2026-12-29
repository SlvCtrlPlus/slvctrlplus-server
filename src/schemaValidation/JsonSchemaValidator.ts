import type { Ajv, ErrorObject, ValidateFunction } from 'ajv';
import type { Static, TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';

export default class JsonSchemaValidator<T extends TSchema>
{
    private readonly ajv: Ajv;

    private readonly schema: T;

    private readonly schemaValidator: ValidateFunction;

    public constructor(ajv: Ajv, schema: T) {
        this.ajv = ajv;
        this.schema = schema;
        this.schemaValidator = ajv.compile(schema);
    }

    public dispose(): void {
        this.ajv.removeSchema(this.schema);
    }

    /** Whether it validates against `schema`: the same object, or one with the same content. */
    public isFor(schema: TSchema): boolean {
        return schema === this.schema || Value.Equal(schema, this.schema);
    }

    public validate(data: unknown): data is Static<T> {
        return this.schemaValidator(data);
    }

    public getValidationErrors(): ErrorObject[] {
        return this.schemaValidator.errors ?? [];
    }

    public getValidationErrorsAsText(): string {
        return this.ajv.errorsText(this.schemaValidator.errors);
    }
}
