import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import { strProperty, boolProperty, floatProperty, choiceProperty, readOnlyProperty, writeOnlyProperty } from '../../attribute/attributeSchema.js';

const BYTE = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';

/** `r,g,b` with every channel 0-255. */
export const RGB_COLOR_PATTERN = `^${BYTE},${BYTE},${BYTE}$`;

const bpmTrendChoices = [
    { value: 'up', label: 'Up' },
    { value: 'down', label: 'Down' },
    { value: 'stable', label: 'Stable' },
] as const;

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type, @typescript-eslint/explicit-module-boundary-types
const airoticAttributesSchema = () => Type.Object({
    // unknown until the bottle advertises them or they're set
    restColor: Type.Optional(strProperty({ label: 'Rest Color', pattern: RGB_COLOR_PATTERN })),
    breathInColor: Type.Optional(strProperty({ label: 'Breath In Color', pattern: RGB_COLOR_PATTERN })),
    resetColors: writeOnlyProperty(boolProperty({ label: 'Reset Colors' })),
    reboot: writeOnlyProperty(boolProperty({ label: 'Reboot bottle' })),
    breathsPerMin: Type.Optional(readOnlyProperty(floatProperty({ label: 'Breaths/min', uom: 'breaths/min' }))),
    bpmTrend: Type.Optional(readOnlyProperty(choiceProperty(strProperty({ label: 'BPM Trend' }), { choices: bpmTrendChoices }))),
}, { additionalProperties: false });

export type AiroticAttributesSchema = ReturnType<typeof airoticAttributesSchema>;

export type AiroticAttributeValues = Static<AiroticAttributesSchema>;

export type BpmTrend = NonNullable<AiroticAttributeValues['bpmTrend']>;

export default airoticAttributesSchema;
