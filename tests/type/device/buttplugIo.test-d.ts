import { expectTypeOf } from 'vitest';
import type ButtplugIoDevice from '../../../src/device/protocol/buttplugIo/buttplugIoDevice.js';
import type { ButtplugIoAttributeValues } from '../../../src/device/protocol/buttplugIo/buttplugIoAttributesSchema.js';

declare const device: ButtplugIoDevice;

// --- Attribute values: actuators are numbers or booleans, sensors numbers ---
expectTypeOf<ButtplugIoAttributeValues['Vibrate-0']>().toEqualTypeOf<number | boolean>();
expectTypeOf<ButtplugIoAttributeValues['Battery-0']>().toEqualTypeOf<number>();

// --- Actuator attributes can be written ---
void device.updateDeviceData({ 'Vibrate-0': 50 });
void device.updateDeviceData({ 'Rotate-1': true });
void device.updateDeviceData({ 'Unknown-0': 1 });

// @ts-expect-error attribute value cannot be a string
void device.updateDeviceData({ 'Vibrate-0': 'fast' });

// --- Sensor attributes are read-only ---
// @ts-expect-error sensors can't be written
void device.updateDeviceData({ 'Battery-0': 50 });
// @ts-expect-error sensors can't be written
void device.updateDeviceData({ 'Pressure-1': 5 });

// --- Keys must follow the `<type>-<index>` pattern ---
// @ts-expect-error unknown actuator/sensor type is rejected
void device.updateDeviceData({ 'Foobar-0': 1 });
// @ts-expect-error attribute key must include a numeric index suffix
void device.updateDeviceData({ 'Vibrate': 1 });
// @ts-expect-error attribute key index suffix must be numeric
void device.updateDeviceData({ 'Vibrate-abc': 1 });
