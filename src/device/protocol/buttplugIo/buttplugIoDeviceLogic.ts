import { Type } from '@sinclair/typebox';
import type { ButtplugClientDevice } from 'buttplug';
import type { DeviceLogic, DeviceLogicEventEmitter, DeviceAttributes, UpdateHandlers } from '../../logic/deviceLogic.js';
import type Logger from '../../../logging/Logger.js';
import { boolProperty, intProperty, rangeProperty, readOnlyProperty } from '../../attribute/attributeSchema.js';
import type {
    ButtplugIoActuatorKey,
    ButtplugIoAttributeProperties,
    ButtplugIoAttributesSchema,
    ButtplugIoSensorKey,
} from './buttplugIoAttributesSchema.js';

export default class ButtplugIoDeviceLogic implements DeviceLogic<ButtplugIoAttributesSchema>
{
    private static readonly SENSOR_POLL_INTERVAL_MS = 100;
    private static readonly RANGE_BOUNDS_LENGTH = 2;
    private static readonly BOOLEAN_STEP_COUNT = 2;

    public readonly type = 'buttplugIo';

    public readonly info: { deviceModel: string };

    public readonly events: DeviceLogicEventEmitter;

    private readonly buttplugClientDevice: ButtplugClientDevice;

    private readonly logger: Logger;

    private readonly attributes: DeviceAttributes<ButtplugIoAttributesSchema>;

    private readonly deviceRemovedHandler: () => void;

    public constructor(buttplugClientDevice: ButtplugClientDevice, events: DeviceLogicEventEmitter, logger: Logger) {
        this.buttplugClientDevice = buttplugClientDevice;
        this.events = events;
        this.logger = logger;
        this.info = { deviceModel: buttplugClientDevice.name };
        this.attributes = ButtplugIoDeviceLogic.parseDevice(buttplugClientDevice);

        this.deviceRemovedHandler = (): void => {
            this.events.emit('disconnect');
        };
        this.buttplugClientDevice.on('deviceremoved', this.deviceRemovedHandler);
    }

    /** Only the sensors have to be polled. */
    public get pollInterval(): number | undefined {
        const sensorCount = this.buttplugClientDevice.messageAttributes.SensorReadCmd?.length ?? 0;

        return (sensorCount === 0) ? undefined : ButtplugIoDeviceLogic.SENSOR_POLL_INTERVAL_MS;
    }

    public getAttributes(): DeviceAttributes<ButtplugIoAttributesSchema> {
        return this.attributes;
    }

    /** One handler per actuator. */
    public updateHandlers(): UpdateHandlers<ButtplugIoAttributesSchema> {
        const actuators = this.buttplugClientDevice.messageAttributes.ScalarCmd ?? [];

        return Object.fromEntries(actuators.map(({ ActuatorType, Index, StepCount }) => {
            const key: ButtplugIoActuatorKey = `${ActuatorType}-${Index}`;

            return [key, async (value: number | boolean): Promise<void> => {
                await this.buttplugClientDevice.scalar({
                    ActuatorType,
                    Index,
                    Scalar: typeof value === 'boolean' ? Number(value) : value / StepCount,
                });
                this.attributes.values[key] = value;
            }];
        }));
    }

    public async poll(): Promise<void> {
        for (const sensor of this.buttplugClientDevice.messageAttributes.SensorReadCmd ?? []) {
            const [value] = await this.buttplugClientDevice.sensorRead(sensor.Index, sensor.SensorType);

            if (undefined === value || isNaN(value)) {
                this.logger.warn(`Ignoring invalid value '${value}' of sensor type '${sensor.SensorType}' and index '${sensor.Index}', supposed to be a number`);
                continue;
            }

            const key: ButtplugIoSensorKey = `${sensor.SensorType}-${sensor.Index}`;
            this.attributes.values[key] = Math.trunc(value);
        }
    }

    public async close(): Promise<void> {
        this.buttplugClientDevice.off('deviceremoved', this.deviceRemovedHandler);

        return Promise.resolve();
    }

    /** The attributes for the actuators and sensors of the device, which all start at 0 or off. */
    private static parseDevice(buttplugDevice: ButtplugClientDevice): DeviceAttributes<ButtplugIoAttributesSchema> {
        const properties: ButtplugIoAttributeProperties = {};
        const actuatorValues: Record<ButtplugIoActuatorKey, number | boolean> = {};
        const sensorValues: Record<ButtplugIoSensorKey, number> = {};

        for (const { ActuatorType, Index, StepCount, FeatureDescriptor: label } of buttplugDevice.messageAttributes.ScalarCmd ?? []) {
            const key: ButtplugIoActuatorKey = `${ActuatorType}-${Index}`;

            if (StepCount !== ButtplugIoDeviceLogic.BOOLEAN_STEP_COUNT) {
                properties[key] = rangeProperty(intProperty({ label, default: 0 }), { min: 0, max: StepCount, incrementStep: 1 });
                actuatorValues[key] = 0;
            } else {
                properties[key] = boolProperty({ label, default: false });
                actuatorValues[key] = false;
            }
        }

        for (const item of buttplugDevice.messageAttributes.SensorReadCmd ?? []) {
            const key: ButtplugIoSensorKey = `${item.SensorType}-${item.Index}`;
            const property = intProperty({ label: item.FeatureDescriptor, default: 0 });

            // A range is defined by two numbers, if there are more or less, fall back
            // to a plain integer attribute. Not that dramatic for a sensor after all.
            if ('SensorRange' in item && Array.isArray(item.SensorRange) && item.SensorRange.length === ButtplugIoDeviceLogic.RANGE_BOUNDS_LENGTH) {
                const lowerBound: unknown = item.SensorRange[0];
                const upperBound: unknown = item.SensorRange[1];

                if (typeof lowerBound !== 'number' || typeof upperBound !== 'number') {
                    throw new Error(`Sensor range for sensor type '${item.SensorType}' and index '${item.Index}' is not a valid number range`);
                }

                properties[key] = readOnlyProperty(rangeProperty(property, { min: lowerBound, max: upperBound, incrementStep: 1 }));
            } else {
                properties[key] = readOnlyProperty(property);
            }

            sensorValues[key] = 0;
        }

        return { schema: Type.Object(properties, { additionalProperties: false }), values: { ...actuatorValues, ...sensorValues } };
    }
}
