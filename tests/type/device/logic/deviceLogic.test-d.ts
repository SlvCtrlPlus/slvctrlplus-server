import { expectTypeOf } from 'vitest';
import { Type } from '@sinclair/typebox';
import type { AnyDeviceLogic, DeviceLogic } from '../../../../src/device/logic/deviceLogic.js';
import type { JsonObject } from '../../../../src/types.js';
import { readOnlyProperty } from '../../../../src/device/attribute/attributeSchema.js';

const schema = Type.Object({
    level: Type.Integer(),
    battery: readOnlyProperty(Type.Integer()),
});

type TestSchema = typeof schema;

declare const logic: DeviceLogic<TestSchema, { alarm: JsonObject }>;

// --- a logic of a concrete schema can be hosted by the core device ---
expectTypeOf(logic).toExtend<AnyDeviceLogic>();

// --- one handler per writable attribute, typed by the schema ---
expectTypeOf(logic.updateHandlers()).toEqualTypeOf<{ level: (value: number) => Promise<void> }>();

// --- the core device can only call a handler with a value checked for it ---
declare const anyHandler: ReturnType<AnyDeviceLogic['updateHandlers']>[string];
declare const uncheckedValue: unknown;

// @ts-expect-error the value isn't checked
void anyHandler(uncheckedValue);
