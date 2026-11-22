import type { DeviceInfo, DeviceNotifications, DeviceSchema, NoDeviceNotifications, WithAnyDeviceUpdate } from './device.js';
import type { Static, TObject } from '@sinclair/typebox';
import Device from './device.js';
import type BidirectionalDeviceTransport from './transport/deviceBidirectionalTransport.js';
import type { AnyDeviceProtocol, AnyMessageWithResponse } from './protocol/deviceProtocol.js';
import type DeviceProtocol from './protocol/deviceProtocol.js';
import type { AnyDeviceConfig, NoDeviceConfig } from './deviceConfig.js';
import type EventEmitter from 'events';
import type Logger from '../logging/Logger.js';
import { logError } from '../util/error.js';
import type JsonSchemaValidatorFactory from '../schemaValidation/JsonSchemaValidatorFactory.js';

export type AnyPeripheralDevice = WithAnyDeviceUpdate<PeripheralDevice<AnyDeviceProtocol>>;

export default abstract class PeripheralDevice<
    TProtocol extends DeviceProtocol<AnyMessageWithResponse>,
    TAttributesSchema extends DeviceSchema = TObject,
    TNotifications extends DeviceNotifications = NoDeviceNotifications,
    TConfig extends AnyDeviceConfig = NoDeviceConfig,
> extends Device<TAttributesSchema, TNotifications, TConfig>
{
    protected readonly transport: BidirectionalDeviceTransport;

    protected readonly protocol: TProtocol;

    protected constructor(
        deviceInfo: DeviceInfo,
        protocol: TProtocol,
        transport: BidirectionalDeviceTransport,
        attributesSchema: TAttributesSchema,
        attributes: Static<TAttributesSchema>,
        validatorFactory: JsonSchemaValidatorFactory,
        config: TConfig,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        super(deviceInfo, attributesSchema, attributes, validatorFactory, config, eventEmitter, logger);

        this.protocol = protocol;
        this.transport = transport;

        this.transport.onClose(() => {
            this.close().catch((err: unknown) => logError(this.logger, 'Error closing device after transport close', err));
        });
    }

    public getTransport(): BidirectionalDeviceTransport {
        return this.transport;
    }

    protected override async doClose(): Promise<void> {
        if (this.transport.isOpen()) {
            await this.transport.close();
        }
    }
}
