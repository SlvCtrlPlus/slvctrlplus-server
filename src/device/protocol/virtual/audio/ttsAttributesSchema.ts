import { Type } from '@sinclair/typebox';
import { strProperty, boolProperty, intProperty, readOnlyProperty, writeOnlyProperty } from '../../../attribute/attributeSchema.js';

export const ttsAttributesSchema = Type.Object({
    text: writeOnlyProperty(strProperty({ label: 'Text' })),
    speaking: readOnlyProperty(boolProperty({ label: 'Currently speaking' })),
    queuing: boolProperty({ label: 'Queuing enabled' }),
    queueLength: readOnlyProperty(intProperty({ label: 'Queue length' })),
}, { additionalProperties: false });

export type TtsAttributesSchema = typeof ttsAttributesSchema;
