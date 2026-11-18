import { expectTypeOf } from 'vitest';
import type Zc95Device from '../../../../src/device/protocol/zc95/zc95Device.js';
import type { Zc95AttributeValues } from '../../../../src/device/protocol/zc95/zc95AttributesSchema.js';
import type { DeviceDataUpdateResult } from '../../../../src/device/device.js';

declare const device: Zc95Device;

// --- getDeviceData returns the full union ---
expectTypeOf(device.getDeviceData()).toEqualTypeOf<Zc95AttributeValues>();

// --- The discriminant narrows the data to the started branch ---
const data = device.getDeviceData();
if (data.patternStarted) {
    expectTypeOf(data.patternAttributes).toEqualTypeOf<Record<string, number>>();
}

// --- updateDeviceData accepts updates of each branch ---
expectTypeOf(device.updateDeviceData({ powerChannels: { 1: 50 } }))
    .toEqualTypeOf<Promise<DeviceDataUpdateResult<Zc95AttributeValues>>>();
void device.updateDeviceData({ patternStarted: true, patternAttributes: { 5: 1 } });
void device.updateDeviceData({ patternStarted: false });

// --- ... but not updates mixing the stopped branch with started-only attributes ---
// @ts-expect-error powerChannels only exist while a pattern is started
void device.updateDeviceData({ patternStarted: false, powerChannels: { 1: 5 } });
// @ts-expect-error patternAttributes only exist while a pattern is started
void device.updateDeviceData({ patternStarted: false, patternAttributes: { 5: 1 } });
// @ts-expect-error unknown power channel
void device.updateDeviceData({ powerChannels: { 7: 5 } });
