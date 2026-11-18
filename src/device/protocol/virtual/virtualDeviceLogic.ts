import type { DeviceDataUpdate, DeviceSchema } from '../../device.js';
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
     * Carries out a validated client update.
     * @returns the new data. Default: the update merged into the current data. Logics with write-only
     * attributes override this, as those are not part of the data.
     */
    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public async applyDeviceData(
        data: Static<TAttributesSchema>,
        update: DeviceDataUpdate<TAttributesSchema>,
    ): Promise<Static<TAttributesSchema>> {
        return Promise.resolve({ ...data, ...update });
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
}
