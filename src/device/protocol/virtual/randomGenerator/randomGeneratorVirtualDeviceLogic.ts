import type { EventEmitter } from 'events';
import { Type } from '@sinclair/typebox';
import type { DeviceLogic, DeviceLogicEventMap, DeviceLogicState, UpdateHandlers } from '../../../logic/deviceLogic.js';
import type { RandomGeneratorVirtualDeviceConfig } from './randomGeneratorVirtualDeviceConfig.js';
import { intProperty, rangeProperty, readOnlyProperty } from '../../../attribute/attributeSchema.js';
import { VIRTUAL_DEVICE_FIRMWARE_VERSION, VIRTUAL_DEVICE_TYPE } from '../virtualDeviceInfo.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const randomGeneratorAttributesSchema = ({ min, max }: RandomGeneratorVirtualDeviceConfig) => Type.Object({
    value: readOnlyProperty(rangeProperty(intProperty({ label: 'Random number' }), { min, max, incrementStep: 1 })),
}, { additionalProperties: false });

type RandomGeneratorAttributesSchema = ReturnType<typeof randomGeneratorAttributesSchema>;

/** Emulates a sensor that sends a new random number by itself every `INTERVAL_MS`. */
export default class RandomGeneratorVirtualDeviceLogic implements DeviceLogic<RandomGeneratorAttributesSchema> {
    private static readonly INTERVAL_MS = 100;

    public readonly type = VIRTUAL_DEVICE_TYPE;

    public readonly info = { deviceModel: 'randomGenerator', fwVersion: VIRTUAL_DEVICE_FIRMWARE_VERSION };

    public readonly events: EventEmitter<DeviceLogicEventMap>;

    private readonly config: RandomGeneratorVirtualDeviceConfig;

    private readonly schema: RandomGeneratorAttributesSchema;

    private value: number;

    private interval: NodeJS.Timeout | undefined;

    public constructor(config: RandomGeneratorVirtualDeviceConfig, events: EventEmitter<DeviceLogicEventMap>) {
        if (config.min >= config.max) {
            throw new Error(
                `Invalid random generator config: min (${config.min}) must be less than max (${config.max})`,
            );
        }

        this.config = config;
        this.events = events;
        this.schema = randomGeneratorAttributesSchema(config);
        this.value = this.nextNumber();
    }

    public async probe(): Promise<boolean> {
        this.interval = setInterval(() => {
            this.value = this.nextNumber(this.value);
            this.events.emit('change');
        }, RandomGeneratorVirtualDeviceLogic.INTERVAL_MS);

        return Promise.resolve(true);
    }

    public getState(): DeviceLogicState<RandomGeneratorAttributesSchema> {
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
