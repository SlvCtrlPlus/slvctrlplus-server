import type { AnyVirtualDeviceLogic, ExtractConfig } from './virtualDeviceLogic.js';
import type Logger from '../../../logging/Logger.js';
import type VirtualDeviceLogicFactory from './virtualDeviceLogicFactory.js';

type Constructor<TDeviceLogic extends AnyVirtualDeviceLogic> = new (config: ExtractConfig<TDeviceLogic>, logger: Logger) => TDeviceLogic;

export default class GenericVirtualDeviceLogicFactory<
    TDeviceLogic extends AnyVirtualDeviceLogic,
> implements VirtualDeviceLogicFactory<TDeviceLogic>
{
    private readonly ctor: Constructor<TDeviceLogic>;

    private readonly logger: Logger;

    private constructor(ctor: Constructor<TDeviceLogic>, logger: Logger) {
        this.ctor = ctor;
        this.logger = logger;
    }

    public static from<TDeviceLogic extends AnyVirtualDeviceLogic>(
        genericVirtualDeviceLogicLogicConstructor: Constructor<TDeviceLogic>,
        logger: Logger,
    ): GenericVirtualDeviceLogicFactory<TDeviceLogic> {
        return new GenericVirtualDeviceLogicFactory(
            genericVirtualDeviceLogicLogicConstructor,
            logger,
        );
    }

    public create(config: ExtractConfig<TDeviceLogic>): TDeviceLogic {
        return new this.ctor(config, this.logger);
    }

    public forDeviceType(): string
    {
        return this.ctor.name;
    }
}
