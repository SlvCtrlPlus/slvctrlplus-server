import type KnownDeviceRegistry from '../../knownDeviceRegistry.js';
import type DateFactory from '../../../factory/dateFactory.js';
import type Logger from '../../../logging/Logger.js';
import type { EStim2bStatus } from './estim2bProtocol.js';
import type EStim2bProtocol from './estim2bProtocol.js';
import EStim2bDevice from './estim2bDevice.js';
import type DeviceBidirectionalTransport from '../../transport/deviceBidirectionalTransport.js';
import type EventEmitterFactory from '../../../factory/eventEmitterFactory.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';
import type { DetectionId } from '../../deviceId.js';
import { DeviceId } from '../../deviceId.js';
import { estim2bAttributesSchema, getPulseConfigForMode } from './estim2bAttributesSchema.js';

export default class Estim2bDeviceFactory
{
    private readonly dateFactory: DateFactory;

    private readonly knownDeviceRegistry: KnownDeviceRegistry;

    private readonly logger: Logger;

    private readonly eventEmitterFactory: EventEmitterFactory;

    private readonly jsonSchemaValidatorFactory: JsonSchemaValidatorFactory;

    public constructor(
        dateFactory: DateFactory,
        eventEmitterFactory: EventEmitterFactory,
        knownDeviceRegistry: KnownDeviceRegistry,
        jsonSchemaValidatorFactory: JsonSchemaValidatorFactory,
        logger: Logger,
    ) {
        this.dateFactory = dateFactory;
        this.eventEmitterFactory = eventEmitterFactory;
        this.knownDeviceRegistry = knownDeviceRegistry;
        this.jsonSchemaValidatorFactory = jsonSchemaValidatorFactory;
        this.logger = logger;
    }

    public create(
        detectionId: DetectionId,
        protocol: EStim2bProtocol,
        transport: DeviceBidirectionalTransport,
        initialStatus: EStim2bStatus,
        provider: string,
    ): EStim2bDevice {
        const knownDevice = this.knownDeviceRegistry.resolve(DeviceId.fromDetectionId(detectionId), 'estim2b', provider);
        const pulseConfig = getPulseConfigForMode(initialStatus.currentMode);
        const schema = estim2bAttributesSchema(pulseConfig);
        const attributes = EStim2bDevice.attributesFromStatus(initialStatus, pulseConfig);

        const device = new EStim2bDevice(
            {
                deviceId: knownDevice.id,
                deviceName: knownDevice.name,
                provider: provider,
                connectedSince: this.dateFactory.now(),
                controllable: true,
            },
            initialStatus.firmwareVersion,
            protocol,
            transport,
            schema,
            attributes,
            this.jsonSchemaValidatorFactory,
            this.eventEmitterFactory.create(),
            this.logger,
        );

        // not persisted: the device has no serial number, its id only identifies the serial adapter or port
        return device;
    }
}
