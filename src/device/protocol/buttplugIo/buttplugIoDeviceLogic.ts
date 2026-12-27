import type { EventEmitter } from 'events';
import type { ButtplugClientDevice } from 'buttplug';
import type { DeviceLogic, DeviceLogicEventMap, DeviceLogicState, UpdateHandlers } from '../../logic/deviceLogic.js';
import type Logger from '../../../logging/Logger.js';
import buttplugIoAttributesSchema from './buttplugIoAttributesSchema.js';
import type {
    ButtplugIoActuatorKey,
    ButtplugIoAttributesSchema,
    ButtplugIoAttributeValues,
    ButtplugIoDescriptor,
    ButtplugIoSensorDescriptor,
} from './buttplugIoAttributesSchema.js';

type ButtplugIoEventMap = DeviceLogicEventMap;

/** Sensors are read-only for clients, but the logic sets them. */
type ButtplugIoValues = { -readonly [K in keyof ButtplugIoAttributeValues]: ButtplugIoAttributeValues[K] };

export default class ButtplugIoDeviceLogic implements DeviceLogic<ButtplugIoAttributesSchema>
{
    private static readonly SENSOR_POLL_INTERVAL_MS = 100;
    private static readonly RANGE_BOUNDS_LENGTH = 2;
    private static readonly BOOLEAN_STEP_COUNT = 2;

    public readonly type = 'buttplugIo';

    public readonly info: { deviceModel: string };

    public readonly events: EventEmitter<ButtplugIoEventMap>;

    private readonly buttplugClientDevice: ButtplugClientDevice;

    private readonly logger: Logger;

    private readonly schema: ButtplugIoAttributesSchema;

    private readonly values: ButtplugIoValues;

    private readonly deviceRemovedHandler: () => void;

    public constructor(buttplugClientDevice: ButtplugClientDevice, events: EventEmitter<ButtplugIoEventMap>, logger: Logger) {
        const { descriptors, values } = ButtplugIoDeviceLogic.parseDevice(buttplugClientDevice);

        this.buttplugClientDevice = buttplugClientDevice;
        this.events = events;
        this.logger = logger;
        this.info = { deviceModel: buttplugClientDevice.name };
        this.schema = buttplugIoAttributesSchema(descriptors);
        this.values = values;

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

    /** The server only reports devices it's connected to already. */
    public async probe(): Promise<boolean> {
        return Promise.resolve(true);
    }

    public getState(): DeviceLogicState<ButtplugIoAttributesSchema> {
        return { schema: this.schema, values: this.values };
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
                this.values[key] = value;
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

            const key: ButtplugIoSensorDescriptor['key'] = `${sensor.SensorType}-${sensor.Index}`;
            this.values[key] = Math.trunc(value);
        }
    }

    public async close(): Promise<void> {
        this.buttplugClientDevice.off('deviceremoved', this.deviceRemovedHandler);

        return Promise.resolve();
    }

    private static parseDevice(buttplugDevice: ButtplugClientDevice): { descriptors: ButtplugIoDescriptor[], values: ButtplugIoValues } {
        const descriptors: ButtplugIoDescriptor[] = [];
        const actuatorValues: Record<ButtplugIoActuatorKey, number | boolean> = {};
        const sensorValues: Record<ButtplugIoSensorDescriptor['key'], number> = {};

        for (const item of buttplugDevice.messageAttributes.ScalarCmd ?? []) {
            const key: ButtplugIoActuatorKey = `${item.ActuatorType}-${item.Index}`;

            if (item.StepCount !== ButtplugIoDeviceLogic.BOOLEAN_STEP_COUNT) {
                descriptors.push({ key, label: item.FeatureDescriptor, kind: 'range', min: 0, max: item.StepCount });
                actuatorValues[key] = 0;
            } else {
                descriptors.push({ key, label: item.FeatureDescriptor, kind: 'bool' });
                actuatorValues[key] = false;
            }
        }

        for (const item of buttplugDevice.messageAttributes.SensorReadCmd ?? []) {
            const key: ButtplugIoSensorDescriptor['key'] = `${item.SensorType}-${item.Index}`;

            // A range is defined by two numbers, if there are more or less, fall back
            // to a plain integer attribute. Not that dramatic for a sensor after all.
            if ('SensorRange' in item && Array.isArray(item.SensorRange) && item.SensorRange.length === ButtplugIoDeviceLogic.RANGE_BOUNDS_LENGTH) {
                const lowerBound: unknown = item.SensorRange[0];
                const upperBound: unknown = item.SensorRange[1];

                if (typeof lowerBound !== 'number' || typeof upperBound !== 'number') {
                    throw new Error(`Sensor range for sensor type '${item.SensorType}' and index '${item.Index}' is not a valid number range`);
                }

                descriptors.push({ key, label: item.FeatureDescriptor, kind: 'rangeInt', min: lowerBound, max: upperBound });
            } else {
                descriptors.push({ key, label: item.FeatureDescriptor, kind: 'int' });
            }

            sensorValues[key] = 0;
        }

        return { descriptors, values: { ...actuatorValues, ...sensorValues } };
    }
}
