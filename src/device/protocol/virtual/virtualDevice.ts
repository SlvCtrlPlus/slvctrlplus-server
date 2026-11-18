import { Exclude, Expose } from 'class-transformer';
import type { DeviceDataApplyError, DeviceDataUpdate, DeviceInfo, NoDeviceNotifications } from '../../device.js';
import Device from '../../device.js';
import DeviceState from '../../deviceState.js';
import type { AnyVirtualDeviceLogic, ExtractSchema, ExtractConfig } from './virtualDeviceLogic.js';
import type VirtualDeviceLogic from './virtualDeviceLogic.js';
import type EventEmitter from 'events';
import type Logger from '../../../logging/Logger.js';
import type { Static } from '@sinclair/typebox';
import { normalizeError } from '../../../util/typeUtils.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

export type AnyVirtualDevice = VirtualDevice<AnyVirtualDeviceLogic>;

// intersection makes TLogic's extracted schema/config resolvable here (opaque TLogic alone can't)
type TypedDeviceLogic<TLogic extends AnyVirtualDeviceLogic> = VirtualDeviceLogic<ExtractSchema<TLogic>, ExtractConfig<TLogic>> & TLogic;

@Exclude()
export default class VirtualDevice<
    TLogic extends AnyVirtualDeviceLogic,
> extends Device<ExtractSchema<TLogic>, NoDeviceNotifications, ExtractConfig<TLogic>> {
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

    public override get getRefreshInterval(): number | undefined {
        return this.deviceLogic.refreshInterval;
    }

    protected override async applyDeviceData(update: DeviceDataUpdate<ExtractSchema<TLogic>>): Promise<DeviceDataApplyError[]> {
        try {
            this.state = DeviceState.busy;
            this.setDeviceData(await this.deviceLogic.applyDeviceData(this.getDeviceData(), update));
        } catch (e: unknown) {
            return [{ path: '/', message: normalizeError(e).message }];
        } finally {
            this.state = DeviceState.ready;
        }

        return [];
    }

    protected override async doClose(): Promise<void> {
        await this.deviceLogic.close();
    }

    protected override async doRefresh(): Promise<void> {
        try {
            this.setDeviceData(await this.deviceLogic.refresh(this.getDeviceData()));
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

    /**
     * Replaces the data with the data computed by the logic, including read-only attributes.
     * @throws DeviceDataValidationError if the data does not match the schema.
     */
    private setDeviceData(data: Static<ExtractSchema<TLogic>>): void {
        this.validateCandidate(data);
        this.data = data;
    }
}
