import { Exclude, Expose } from 'class-transformer';
import type { DeviceInfo, DeviceSchema, GeneratedUpdateHandlers, NoDeviceNotifications, UpdateHandler } from '../../device.js';
import type { Static } from '@sinclair/typebox';
import Device from '../../device.js';
import DeviceState from '../../deviceState.js';
import type { AnyVirtualDeviceLogic, ExtractSchema, ExtractConfig } from './virtualDeviceLogic.js';
import type VirtualDeviceLogic from './virtualDeviceLogic.js';
import type EventEmitter from 'events';
import type Logger from '../../../logging/Logger.js';
import { normalizeError } from '../../../util/typeUtils.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

export type AnyVirtualDevice = VirtualDevice<AnyVirtualDeviceLogic>;

// intersection makes TLogic's extracted schema/config resolvable here (opaque TLogic alone can't)
type TypedDeviceLogic<TLogic extends AnyVirtualDeviceLogic> = VirtualDeviceLogic<ExtractSchema<TLogic>, ExtractConfig<TLogic>> & TLogic;

/** The value has been validated against the schema before the handler is called. */
type LogicUpdateHandler<TAttributesSchema extends DeviceSchema> =
    UpdateHandler<unknown, [data: Static<TAttributesSchema>], Static<TAttributesSchema>>;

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
        openError?: Error,
    ) {
        const setup = deviceLogic.configureDevice();
        super(deviceInfo, setup.schema, setup.data, validatorFactory, config, eventEmitter, logger);

        this.deviceModel = deviceModel;
        this.fwVersion = fwVersion;
        this.deviceLogic = deviceLogic;

        if (undefined !== openError) {
            this.state = DeviceState.error;
            this.errorInfo = { reason: openError.message, occurredAt: new Date() };
        }
    }

    public override get getRefreshInterval(): number | undefined {
        return this.deviceLogic.refreshInterval;
    }

    /** The logic's handlers, storing the data they return. */
    protected override updateHandlers(): GeneratedUpdateHandlers {
        return Object.fromEntries(Object.entries<unknown>(this.deviceLogic.updateHandlers())
            .filter((entry): entry is [string, LogicUpdateHandler<ExtractSchema<TLogic>>] => typeof entry[1] === 'function')
            .map(([key, handler]) => [
                key,
                async (value: unknown): Promise<void> => {
                    this.data = await handler(value, this.getDeviceData());
                },
            ]));
    }

    protected override async doClose(): Promise<void> {
        await this.deviceLogic.close();
    }

    protected override async doRefresh(): Promise<void> {
        try {
            this.data = await this.deviceLogic.refresh(this.getDeviceData());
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
