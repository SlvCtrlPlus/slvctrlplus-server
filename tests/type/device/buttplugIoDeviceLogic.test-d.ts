import { expectTypeOf } from 'vitest';
import type ButtplugIoDeviceLogic from '../../../src/device/protocol/buttplugIo/buttplugIoDeviceLogic.js';
import type { ButtplugIoAttributeValues } from '../../../src/device/protocol/buttplugIo/buttplugIoAttributesSchema.js';
import type { AnyDeviceLogic } from '../../../src/device/logic/deviceLogic.js';

declare const logic: ButtplugIoDeviceLogic;

expectTypeOf(logic).toExtend<AnyDeviceLogic>();

// --- Attribute values: actuators are numbers or booleans, sensors numbers ---
expectTypeOf<ButtplugIoAttributeValues['Vibrate-0']>().toEqualTypeOf<number | boolean>();
expectTypeOf<ButtplugIoAttributeValues['Battery-0']>().toEqualTypeOf<number>();

const handlers = logic.updateHandlers();

// --- Actuator attributes can be written ---
expectTypeOf(handlers['Vibrate-0']).parameter(0).toEqualTypeOf<number | boolean>();
expectTypeOf(handlers['Unknown-0']).parameter(0).toEqualTypeOf<number | boolean>();

// --- Sensor attributes are read-only ---
// @ts-expect-error sensors can't be written
void handlers['Battery-0'];
// @ts-expect-error sensors can't be written
void handlers['Pressure-1'];

// --- Keys must follow the `<type>-<index>` pattern ---
// @ts-expect-error unknown actuator/sensor type is rejected
void handlers['Foobar-0'];
// @ts-expect-error attribute key must include a numeric index suffix
void handlers['Vibrate'];
// @ts-expect-error attribute key index suffix must be numeric
void handlers['Vibrate-abc'];
