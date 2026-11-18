import { expectTypeOf } from 'vitest';
import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import {
    boolProperty,
    choiceProperty,
    floatProperty,
    intProperty,
    listProperty,
    rangeProperty,
    readOnlyProperty,
    strProperty,
    writeOnlyProperty,
} from '../../../src/device/attribute/attributeSchema.js';
import type { DeviceDataUpdate } from '../../../src/device/device.js';

// --- Scalar properties ---
expectTypeOf<Static<ReturnType<typeof intProperty>>>().toEqualTypeOf<number>();
expectTypeOf<Static<ReturnType<typeof floatProperty>>>().toEqualTypeOf<number>();
expectTypeOf<Static<ReturnType<typeof boolProperty>>>().toEqualTypeOf<boolean>();
expectTypeOf<Static<ReturnType<typeof strProperty>>>().toEqualTypeOf<string>();

// --- range/list keep the base value type ---
const range = rangeProperty(intProperty({ label: 'Level' }), { min: 0, max: 100, incrementStep: 1 });
expectTypeOf<Static<typeof range>>().toEqualTypeOf<number>();

const list = listProperty(intProperty({ label: 'Mode' }), { choices: [{ value: 1, label: 'One' }] });
expectTypeOf<Static<typeof list>>().toEqualTypeOf<number>();
// @ts-expect-error choice values must match the base type
listProperty(intProperty({ label: 'Mode' }), { choices: [{ value: 'one', label: 'One' }] });

// --- choiceProperty narrows the value type to the literal choices ---
const choice = choiceProperty(strProperty({ label: 'Trend' }), {
    choices: [{ value: 'up', label: 'Up' }, { value: 'down', label: 'Down' }],
});
expectTypeOf<Static<typeof choice>>().toEqualTypeOf<'up' | 'down'>();

// --- readOnlyProperty makes the attribute readonly in data and excludes it from updates ---
const schema = Type.Object({
    level: intProperty({ label: 'Level' }),
    battery: readOnlyProperty(intProperty({ label: 'Battery' })),
});
expectTypeOf<Static<typeof schema>>().toEqualTypeOf<{ level: number; readonly battery: number }>();
expectTypeOf<{ level: number }>().toExtend<DeviceDataUpdate<typeof schema>>();
expectTypeOf<{ battery: number }>().not.toExtend<DeviceDataUpdate<typeof schema>>();

// --- writeOnlyProperty makes the attribute optional in data, but keeps it writable ---
const actionSchema = Type.Object({
    reboot: writeOnlyProperty(boolProperty({ label: 'Reboot' })),
});
expectTypeOf<Static<typeof actionSchema>>().toEqualTypeOf<{ reboot?: boolean }>();
expectTypeOf<{ reboot: true }>().toExtend<DeviceDataUpdate<typeof actionSchema>>();
