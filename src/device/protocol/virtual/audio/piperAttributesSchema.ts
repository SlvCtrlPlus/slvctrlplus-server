import { Type } from '@sinclair/typebox';
import { strProperty, boolProperty, writeOnlyProperty } from '../../../attribute/attributeSchema.js';

export const piperAttributesSchema = Type.Object({
    text: writeOnlyProperty(strProperty({ label: 'Text' })),
    queuing: boolProperty({ label: 'Queuing enabled' }),
}, { additionalProperties: false });

export type PiperAttributesSchema = typeof piperAttributesSchema;
