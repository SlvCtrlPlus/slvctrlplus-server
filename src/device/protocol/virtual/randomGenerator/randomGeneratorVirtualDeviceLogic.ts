import VirtualDeviceLogic from '../virtualDeviceLogic.js';
import type { VirtualDeviceSetup, VirtualDeviceUpdateHandlers } from '../virtualDeviceLogic.js';
import type { RandomGeneratorVirtualDeviceConfig } from './randomGeneratorVirtualDeviceConfig.js';
import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';
import { intProperty, readOnlyProperty } from '../../../attribute/attributeSchema.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const randomGeneratorAttributesSchema = () => Type.Object({
    value: readOnlyProperty(intProperty({ label: 'Random number' })),
}, { additionalProperties: false });

type RandomGeneratorAttributesSchema = ReturnType<typeof randomGeneratorAttributesSchema>;
type RandomGeneratorAttributeValues = Static<RandomGeneratorAttributesSchema>;

export default class RandomGeneratorVirtualDeviceLogic extends VirtualDeviceLogic<
    RandomGeneratorAttributesSchema,
    RandomGeneratorVirtualDeviceConfig
> {
    private static readonly REFRESH_INTERVAL_MS = 100;

    public constructor(config: RandomGeneratorVirtualDeviceConfig) {
        super(config);

        if (config.min >= config.max) {
            throw new Error(
                `Invalid random generator config: min (${config.min}) must be less than max (${config.max})`,
            );
        }
    }

    public override get refreshInterval(): number {
        return RandomGeneratorVirtualDeviceLogic.REFRESH_INTERVAL_MS;
    }

    public override async refresh(data: RandomGeneratorAttributeValues): Promise<RandomGeneratorAttributeValues> {
        const currentNumber = data.value;
        let newNumber: number;

        do {
            newNumber = Math.floor(Math.random() * (this.config.max - this.config.min + 1)) + this.config.min;
        } while (newNumber === currentNumber);

        return Promise.resolve({ value: newNumber });
    }

    public override configureDevice(): VirtualDeviceSetup<RandomGeneratorAttributesSchema> {
        return {
            schema: randomGeneratorAttributesSchema(),
            data: {
                value: 0,
            },
        };
    }

    public override updateHandlers(): VirtualDeviceUpdateHandlers<RandomGeneratorAttributesSchema> {
        return {};
    }
}
