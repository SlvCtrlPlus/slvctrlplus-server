import { expectTypeOf } from 'vitest';
import type EStim2bDevice from '../../../src/device/protocol/estim2b/estim2bDevice.js';
import type { EStim2bMode } from '../../../src/device/protocol/estim2b/estim2bProtocol.js';
import type { EStim2bAttributeValues } from '../../../src/device/protocol/estim2b/estim2bAttributesSchema.js';

declare const device: EStim2bDevice;
declare const mode: EStim2bMode;

// --- Attribute values ---
expectTypeOf<EStim2bAttributeValues['mode']>().toEqualTypeOf<EStim2bMode>();
expectTypeOf<EStim2bAttributeValues['channelALevel']>().toEqualTypeOf<number>();
expectTypeOf<EStim2bAttributeValues['highPowerMode']>().toEqualTypeOf<boolean>();
expectTypeOf<EStim2bAttributeValues['batteryStatus']>().toEqualTypeOf<'mains' | 'full' | 'medium' | 'low' | 'critical'>();

// --- Writable attributes are accepted with their value type ---
void device.updateDeviceData({ mode });
void device.updateDeviceData({ channelALevel: 50, channelBLevel: 50 });
void device.updateDeviceData({ pulseFrequency: 10, pulsePwm: 10 });
void device.updateDeviceData({ highPowerMode: true });

// @ts-expect-error mode does not accept a string value
void device.updateDeviceData({ mode: 'bounce' });
// @ts-expect-error channelALevel does not accept a boolean value
void device.updateDeviceData({ channelALevel: true });
// @ts-expect-error highPowerMode does not accept a number value
void device.updateDeviceData({ highPowerMode: 1 });

// --- Read-only and unknown attributes are rejected ---
// @ts-expect-error channelsJoined is read-only
void device.updateDeviceData({ channelsJoined: true });
// @ts-expect-error batteryStatus is read-only
void device.updateDeviceData({ batteryStatus: 'mains' });
// @ts-expect-error unknown attribute
void device.updateDeviceData({ doesNotExist: 1 });
