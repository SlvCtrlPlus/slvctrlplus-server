import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import { strProperty, boolProperty, floatProperty, choiceProperty, readOnlyProperty, writeOnlyProperty } from '../../attribute/attributeSchema.js';

const bpmTrendChoices = [
    { value: 'up', label: 'Up' },
    { value: 'down', label: 'Down' },
    { value: 'stable', label: 'Stable' },
] as const;

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type, @typescript-eslint/explicit-module-boundary-types
const airoticAttributesSchema = () => Type.Object({
    restColor: strProperty({ label: 'Rest Color' }),
    breathInColor: strProperty({ label: 'Breath In Color' }),
    resetColors: writeOnlyProperty(boolProperty({ label: 'Reset Colors' })),
    reboot: writeOnlyProperty(boolProperty({ label: 'Reboot bottle' })),
    breathsPerMin: Type.Optional(readOnlyProperty(floatProperty({ label: 'Breaths/min', uom: 'breaths/min' }))),
    bpmTrend: Type.Optional(readOnlyProperty(choiceProperty(strProperty({ label: 'BPM Trend' }), { choices: bpmTrendChoices }))),
}, { additionalProperties: false });

export type AiroticAttributesSchema = ReturnType<typeof airoticAttributesSchema>;

export type AiroticAttributeValues = Static<AiroticAttributesSchema>;

export type BpmTrend = NonNullable<AiroticAttributeValues['bpmTrend']>;

export default airoticAttributesSchema;
