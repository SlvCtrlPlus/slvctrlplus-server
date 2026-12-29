import { Type } from '@sinclair/typebox';
import type { RandomGeneratorVirtualDeviceConfig } from './randomGeneratorVirtualDeviceConfig.js';
import { intProperty, rangeProperty, readOnlyProperty } from '../../../attribute/attributeSchema.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type, @typescript-eslint/explicit-module-boundary-types
export const randomGeneratorAttributesSchema = ({ min, max }: RandomGeneratorVirtualDeviceConfig) => Type.Object({
    value: readOnlyProperty(rangeProperty(intProperty({ label: 'Random number' }), { min, max, incrementStep: 1 })),
}, { additionalProperties: false });

export type RandomGeneratorAttributesSchema = ReturnType<typeof randomGeneratorAttributesSchema>;
