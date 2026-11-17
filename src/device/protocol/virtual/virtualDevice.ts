import { Exclude, Expose } from 'class-transformer';
import type { DeviceDataApplyError, DeviceDataPatch, DeviceDataUpdate, DeviceInfo, NoDeviceNotifications } from '../../device.js';
import Device from '../../device.js';
import DeviceState from '../../deviceState.js';
import type { AnyVirtualDeviceLogic, ExtractDeviceData, ExtractConfig } from './virtualDeviceLogic.js';
import type VirtualDeviceLogic from './virtualDeviceLogic.js';
import type EventEmitter from 'events';
import type Logger from '../../../logging/Logger.js';
import { normalizeError } from '../../../util/typeUtils.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

export type AnyVirtualDevice = VirtualDevice<AnyVirtualDeviceLogic>;

// intersection makes TLogic's extracted device data/config resolvable here (opaque TLogic alone can't)
type TypedDeviceLogic<TLogic extends AnyVirtualDeviceLogic> = VirtualDeviceLogic<ExtractDeviceData<TLogic>, ExtractConfig<TLogic>> & TLogic;

@Exclude()
export default class VirtualDevice<
    TLogic extends AnyVirtualDeviceLogic,
> extends Device<ExtractDeviceData<TLogic>, NoDeviceNotifications, ExtractConfig<TLogic>> {
    @Expose()
    // eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
    private readonly deviceModel: string;

    @Expose()
    // eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
    private readonly fwVersion: string;

    private readonly deviceLogic: TypedDeviceLogic<TLogic>;

    public constructor(
        deviceInfo: DeviceInfo,
        fwVersion: string,
        deviceModel: string,
        config: ExtractConfig<TLogic>,
        deviceLogic: TypedDeviceLogic<TLogic>,
        validatorFactory: JsonSchemaValidatorFactory,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        const setup = deviceLogic.configureDevice();
        super(deviceInfo, setup.schema, setup.data, validatorFactory, config, eventEmitter, logger);

        this.deviceModel = deviceModel;
        this.fwVersion = fwVersion;
        this.deviceLogic = deviceLogic;
    }

    public override get getRefreshInterval(): number {
        return this.deviceLogic.refreshInterval;
    }

    /**
     * Lets the device logic update its own state, including read-only attributes.
     * Validated against the schema like client updates, but not passed to `applyDeviceData`.
     * @throws DeviceDataValidationError if the resulting state does not match the schema.
     */
    public setDeviceState(update: DeviceDataPatch<ExtractDeviceData<TLogic>>): void {
        this.validateCandidate({ ...this.data, ...update });
        Object.assign(this.data, update);
        this.updateLastRefresh();
    }

    // eslint-disable-next-line @typescript-eslint/require-await
    protected override async applyDeviceData(update: DeviceDataUpdate<ExtractDeviceData<TLogic>>): Promise<DeviceDataApplyError[]> {
        Object.assign(this.data, update);

        return [];
    }

    protected override async doClose(): Promise<void> {
        await this.deviceLogic.destroy();
    }

    protected override async doRefresh(): Promise<void> {
        try {
            await this.deviceLogic.refreshData(this);
        } catch (e: unknown) {
            const error = normalizeError(e);
            this.state = DeviceState.error;
            this.errorInfo = {
                reason: error.message,
                occurredAt: new Date(),
            };

            throw error;
        }
    }
}
