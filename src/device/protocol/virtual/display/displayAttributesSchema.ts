import { Type } from '@sinclair/typebox';
import { strProperty } from '../../../attribute/attributeSchema.js';

export const displayAttributesSchema = Type.Object({
    content: strProperty({ label: 'Content' }),
}, { additionalProperties: false });

export type DisplayAttributesSchema = typeof displayAttributesSchema;
