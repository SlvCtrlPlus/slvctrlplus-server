import type { DeviceUpdate, DeviceSchema, UpdateHandlerMap } from '../../device.js';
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

/** One handler per writable attribute: gets the value and the current data, returns the new data. */
export type VirtualDeviceUpdateHandlers<TAttributesSchema extends DeviceSchema> =
    UpdateHandlerMap<DeviceUpdate<TAttributesSchema>, [data: Static<TAttributesSchema>], Static<TAttributesSchema>>;

export type AnyVirtualDeviceLogic = VirtualDeviceLogic<DeviceSchema, AnyDeviceConfig>;

/**
 * Emulates the peripheral of a virtual device: it gets the device's current data and returns the new one,
 * which the device stores.
 */
export default abstract class VirtualDeviceLogic<
    TAttributesSchema extends DeviceSchema = TObject,
    TConfig extends AnyDeviceConfig = NoDeviceConfig,
> {
    protected config: TConfig;

    protected constructor(config: TConfig) {
        this.config = config;
    }

    /** Called once before the device is created. */
    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public async open(): Promise<void> {
        // no-op
    }

    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public async close(): Promise<void> {
        // no-op
    }

    /**
     * Called every `refreshInterval` ms.
     * @returns the new data. Default: the current data.
     */
    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public async refresh(data: Static<TAttributesSchema>): Promise<Static<TAttributesSchema>> {
        return Promise.resolve(data);
    }

    /** `undefined`: the device is not refreshed periodically. */
    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public get refreshInterval(): number | undefined {
        return undefined;
    }

    public abstract configureDevice(): VirtualDeviceSetup<TAttributesSchema>;

    /** Run in this order, see `Device.updateDeviceData`. */
    public abstract updateHandlers(): VirtualDeviceUpdateHandlers<TAttributesSchema>;
}
