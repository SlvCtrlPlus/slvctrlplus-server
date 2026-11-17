import type { AnyVirtualDeviceLogic, ExtractConfig } from './virtualDeviceLogic.js';

type VirtualDeviceLogicFactory<TDeviceLogic extends AnyVirtualDeviceLogic> = {
    create: (config: ExtractConfig<TDeviceLogic>) => TDeviceLogic;

    forDeviceType: () => string;
};

export default VirtualDeviceLogicFactory;
