import type { DeviceLogic, DeviceLogicEventEmitter, DeviceAttributes, UpdateHandlers } from '../../../logic/deviceLogic.js';
import type { RandomGeneratorVirtualDeviceConfig } from './randomGeneratorVirtualDeviceConfig.js';
import { VIRTUAL_DEVICE_TYPE } from '../virtualDeviceType.js';
import { randomGeneratorAttributesSchema } from './randomGeneratorAttributesSchema.js';
import type { RandomGeneratorAttributesSchema } from './randomGeneratorAttributesSchema.js';

/** Emulates a sensor that sends a new random number by itself every `INTERVAL_MS`. */
export default class RandomGeneratorVirtualDeviceLogic implements DeviceLogic<RandomGeneratorAttributesSchema> {
    private static readonly INTERVAL_MS = 100;

    public readonly type = VIRTUAL_DEVICE_TYPE;

    public readonly info = { deviceModel: 'randomGenerator', fwVersion: '1.0.0' };

    public readonly events: DeviceLogicEventEmitter;

    private readonly config: RandomGeneratorVirtualDeviceConfig;

    private readonly schema: RandomGeneratorAttributesSchema;

    private value: number;

    private readonly interval: NodeJS.Timeout;

    public constructor(config: RandomGeneratorVirtualDeviceConfig, events: DeviceLogicEventEmitter) {
        if (config.min >= config.max) {
            throw new Error(
                `Invalid random generator config: min (${config.min}) must be less than max (${config.max})`,
            );
        }

        this.config = config;
        this.events = events;
        this.schema = randomGeneratorAttributesSchema(config);
        this.value = this.nextNumber();
        this.interval = setInterval(() => {
            this.value = this.nextNumber(this.value);
            this.events.emit('attributesChanged');
        }, RandomGeneratorVirtualDeviceLogic.INTERVAL_MS);
    }

    public getAttributes(): DeviceAttributes<RandomGeneratorAttributesSchema> {
        return { schema: this.schema, values: { value: this.value } };
    }

    public updateHandlers(): UpdateHandlers<RandomGeneratorAttributesSchema> {
        return {};
    }

    public async close(): Promise<void> {
        clearInterval(this.interval);

        return Promise.resolve();
    }

    /** A number other than the current one, so every new number is a change. */
    private nextNumber(currentNumber?: number): number {
        let newNumber: number;

        do {
            newNumber = Math.floor(Math.random() * (this.config.max - this.config.min + 1)) + this.config.min;
        } while (newNumber === currentNumber);

        return newNumber;
    }
}
