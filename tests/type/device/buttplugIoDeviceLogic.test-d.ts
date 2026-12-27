import { expectTypeOf } from 'vitest';
import type ButtplugIoDeviceLogic from '../../../src/device/protocol/buttplugIo/buttplugIoDeviceLogic.js';
import type { ButtplugIoAttributesSchema, ButtplugIoAttributeValues } from '../../../src/device/protocol/buttplugIo/buttplugIoAttributesSchema.js';
import type { AnyDeviceLogic, DeviceUpdate } from '../../../src/device/logic/deviceLogic.js';

declare const logic: ButtplugIoDeviceLogic;
declare function update(update: DeviceUpdate<ButtplugIoAttributesSchema>): void;

expectTypeOf(logic).toExtend<AnyDeviceLogic>();

// --- Attribute values: actuators are numbers or booleans, sensors numbers ---
expectTypeOf<ButtplugIoAttributeValues['Vibrate-0']>().toEqualTypeOf<number | boolean>();
expectTypeOf<ButtplugIoAttributeValues['Battery-0']>().toEqualTypeOf<number>();

// --- Actuator attributes can be written ---
expectTypeOf(logic.updateHandlers()['Vibrate-0']).parameter(0).toEqualTypeOf<number | boolean>();
update({ 'Vibrate-0': 50 });
update({ 'Rotate-1': true });
update({ 'Unknown-0': 1 });

// @ts-expect-error attribute value cannot be a string
update({ 'Vibrate-0': 'fast' });

// --- Sensor attributes are read-only ---
// @ts-expect-error sensors can't be written
update({ 'Battery-0': 50 });
// @ts-expect-error sensors can't be written
update({ 'Pressure-1': 5 });

// --- Keys must follow the `<type>-<index>` pattern ---
// @ts-expect-error unknown actuator/sensor type is rejected
update({ 'Foobar-0': 1 });
// @ts-expect-error attribute key must include a numeric index suffix
update({ 'Vibrate': 1 });
// @ts-expect-error attribute key index suffix must be numeric
update({ 'Vibrate-abc': 1 });
