import type VirtualDevice from './virtualDevice.js';
import type { DeviceSchema } from '../../device.js';
import type { AnyDeviceConfig, NoDeviceConfig } from '../../deviceConfig.js';
import type { Static, TObject } from '@sinclair/typebox';

export type VirtualDeviceSetup<TAttributesSchema extends DeviceSchema> = {
    schema: TAttributesSchema;
    data: Static<TAttributesSchema>;
};

export type ExtractSchema<TLogic extends VirtualDeviceLogic<DeviceSchema, AnyDeviceConfig>> =
    TLogic extends VirtualDeviceLogic<infer TAttributesSchema extends DeviceSchema, AnyDeviceConfig>
        ? TAttributesSchema
        : never;

export type ExtractConfig<TLogic extends VirtualDeviceLogic<DeviceSchema, AnyDeviceConfig>> =
    TLogic extends VirtualDeviceLogic<DeviceSchema, infer TConfig extends AnyDeviceConfig>
        ? TConfig
        : never;

export type AnyVirtualDeviceLogic = VirtualDeviceLogic<DeviceSchema, AnyDeviceConfig>;

export default abstract class VirtualDeviceLogic<
    TAttributesSchema extends DeviceSchema = TObject,
    TConfig extends AnyDeviceConfig = NoDeviceConfig,
> {
    protected config: TConfig;

    protected constructor(config: TConfig) {
        this.config = config;
    }

    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public async destroy(): Promise<void> {
        // no-op
    }

    public abstract refreshData(device: VirtualDevice<this>): Promise<void> | void;

    public abstract configureDevice(): VirtualDeviceSetup<TAttributesSchema>;

    public abstract get refreshInterval(): number;
}
