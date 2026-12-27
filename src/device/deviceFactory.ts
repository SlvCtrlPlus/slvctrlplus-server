import type DateFactory from '../factory/dateFactory.js';
import type EventEmitterFactory from '../factory/eventEmitterFactory.js';
import type JsonSchemaValidatorFactory from '../schemaValidation/JsonSchemaValidatorFactory.js';
import type Logger from '../logging/Logger.js';
import type KnownDevice from '../settings/knownDevice.js';
import type { ManagedTransport } from './device.js';
import type { AnyDeviceLogic } from './logic/deviceLogic.js';
import Device from './device.js';

/** Creates the device hosting a logic that has been probed already. */
export default class DeviceFactory
{
    private readonly dateFactory: DateFactory;

    private readonly eventEmitterFactory: EventEmitterFactory;

    private readonly validatorFactory: JsonSchemaValidatorFactory;

    private readonly logger: Logger;

    public constructor(
        dateFactory: DateFactory,
        eventEmitterFactory: EventEmitterFactory,
        validatorFactory: JsonSchemaValidatorFactory,
        logger: Logger,
    ) {
        this.dateFactory = dateFactory;
        this.eventEmitterFactory = eventEmitterFactory;
        this.validatorFactory = validatorFactory;
        this.logger = logger;
    }

    public create(knownDevice: KnownDevice, provider: string, logic: AnyDeviceLogic, transport?: ManagedTransport): Device {
        return new Device(
            {
                deviceId: knownDevice.id,
                deviceName: knownDevice.name,
                provider,
                connectedSince: this.dateFactory.now(),
            },
            logic,
            this.validatorFactory,
            this.eventEmitterFactory.create(),
            this.logger,
            transport,
        );
    }
}
