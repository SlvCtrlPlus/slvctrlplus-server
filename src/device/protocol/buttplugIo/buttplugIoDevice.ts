import { Exclude, Expose } from 'class-transformer';
import type { ButtplugClientDevice } from 'buttplug';
import { ActuatorType } from 'buttplug';
import type { DeviceInfo, UpdateHandlers } from '../../device.js';
import type {
    ButtplugIoActuatorKey,
    ButtplugIoAttributesSchema,
    ButtplugIoAttributeValues,
    ButtplugIoSensorDescriptor,
} from './buttplugIoAttributesSchema.js';
import Device from '../../device.js';
import type EventEmitter from 'events';
import { asyncHandler } from '../../../util/async.js';
import type Logger from '../../../logging/Logger.js';
import { logError } from '../../../util/error.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

@Exclude()
export default class ButtplugIoDevice extends Device<ButtplugIoAttributesSchema>
{
    private static readonly REFRESH_INTERVAL_FOR_SENSOR_DEVICES_MS = 100;

    @Expose()
    // eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
    private readonly deviceModel: string;

    private readonly buttplugClientDevice: ButtplugClientDevice;

    private readonly deviceRemovedHandler: () => void;

    /** Maps actuator keys to their step count (max value for normalization). */
    private readonly actuatorStepCounts: ReadonlyMap<string, number>;

    public constructor(
        deviceInfo: DeviceInfo,
        deviceModel: string,
        buttplugClientDevice: ButtplugClientDevice,
        attributesSchema: ButtplugIoAttributesSchema,
        attributes: ButtplugIoAttributeValues,
        validatorFactory: JsonSchemaValidatorFactory,
        actuatorStepCounts: ReadonlyMap<string, number>,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        super(deviceInfo, attributesSchema, attributes, validatorFactory, {}, eventEmitter, logger);
        this.buttplugClientDevice = buttplugClientDevice;
        this.deviceModel = deviceModel;
        this.actuatorStepCounts = actuatorStepCounts;

        this.deviceRemovedHandler = asyncHandler(
            async () => { await this.close() },
            (e: unknown) => logError(this.logger, `Failed to close removed device '${deviceInfo.deviceId}'`, e),
        );
        this.buttplugClientDevice.on('deviceremoved', this.deviceRemovedHandler);
    }

    public override get getRefreshInterval(): number | undefined {
        const sensorCount = this.buttplugClientDevice.messageAttributes.SensorReadCmd?.length ?? 0;

        return (sensorCount === 0) ? undefined : ButtplugIoDevice.REFRESH_INTERVAL_FOR_SENSOR_DEVICES_MS;
    }

    public get getButtplugClientDevice(): ButtplugClientDevice
    {
        return this.buttplugClientDevice;
    }

    /** One handler per actuator of the schema. */
    protected override updateHandlers(): UpdateHandlers<ButtplugIoAttributesSchema> {
        return Object.fromEntries(Object.entries(this.dataSchema.properties)
            .filter(([, property]) => property.readOnly !== true)
            .map(([key]) => [key, async (value: number | boolean): Promise<void> => this.applyActuatorValue(key, value)]));
    }

    protected override async doClose(): Promise<void> {
        this.buttplugClientDevice.off('deviceremoved', this.deviceRemovedHandler);

        return Promise.resolve();
    }

    protected override async doRefresh(): Promise<void> {
        for (const sensor of this.buttplugClientDevice.messageAttributes.SensorReadCmd ?? []) {
            const value = await this.buttplugClientDevice.sensorRead(sensor.Index, sensor.SensorType);
            const key: ButtplugIoSensorDescriptor['key'] = `${sensor.SensorType}-${sensor.Index}`;

            if (key in this.data) {
                if (undefined === value[0] || isNaN(value[0])) {
                    this.logger.warn(`Received invalid sensor value for sensor type '${sensor.SensorType}' and index '${sensor.Index}': ${JSON.stringify(value)}. Supposed to be a number. Ignoring this value.`);
                    continue;
                }
                this.data[key] = Math.trunc(value[0]);
            }
        }
    }

    protected async send(command: ActuatorType, index: number, value: number): Promise<void> {
        await this.buttplugClientDevice.scalar({
            ActuatorType: command,
            Scalar: value,
            Index: index,
        });
    }

    private async applyActuatorValue(key: string, value: number | boolean): Promise<void> {
        const [actuatorType, indexStr] = key.split('-');

        if (!ButtplugIoDevice.isActuatorTypeKey(actuatorType) || undefined === indexStr) {
            throw new Error(`'${key}' does not correspond to a valid actuator type`);
        }

        const stepCount = this.actuatorStepCounts.get(key);
        let valueToSend: number;

        if (typeof value === 'boolean') {
            valueToSend = value ? 1 : 0;
        } else if (stepCount !== undefined) {
            valueToSend = value / stepCount;
        } else {
            valueToSend = value;
        }

        const index = parseInt(indexStr, 10);
        const actuatorKey: ButtplugIoActuatorKey = `${actuatorType}-${index}`;

        await this.send(actuatorType, index, valueToSend);
        this.data[actuatorKey] = value;
    }

    private static isActuatorTypeKey(key: string | undefined): key is ActuatorType {
        if (undefined === key) {
            return false;
        }

        const actuatorValueSet: (ActuatorType | string)[] = Object.values(ActuatorType);

        return actuatorValueSet.includes(key);
    }
}
