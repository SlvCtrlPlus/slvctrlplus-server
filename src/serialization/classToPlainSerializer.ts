import type { ClassTransformOptions } from 'class-transformer';
import { instanceToPlain } from 'class-transformer';

export default class ClassToPlainSerializer
{
    private readonly options?: ClassTransformOptions;

    public constructor(options?: ClassTransformOptions)
    {
        this.options = options;
    }

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- TOut is caller-specified as a type witness for the result (e.g. serializer.transform<SerializedDevice>(...)), not inferred from another param
    public transform<TOut extends Record<string, unknown>>(object: object): TOut;
    public transform(object: object): Record<string, unknown>
    {
        return instanceToPlain(object, this.options);
    }
}
