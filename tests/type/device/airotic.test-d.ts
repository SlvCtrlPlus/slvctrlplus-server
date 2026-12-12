import { expectTypeOf } from 'vitest';
import type AiroticDevice from '../../../src/device/protocol/airotic/airoticDevice.js';
import type { AiroticAttributeValues } from '../../../src/device/protocol/airotic/airoticAttributesSchema.js';

declare const device: AiroticDevice;

// --- Attribute values ---
expectTypeOf<AiroticAttributeValues['restColor']>().toEqualTypeOf<string | undefined>();
expectTypeOf<AiroticAttributeValues['resetColors']>().toEqualTypeOf<boolean | undefined>();
expectTypeOf<AiroticAttributeValues['breathsPerMin']>().toEqualTypeOf<number | undefined>();
expectTypeOf<AiroticAttributeValues['bpmTrend']>().toEqualTypeOf<'up' | 'down' | 'stable' | undefined>();

// --- Writable attributes are accepted with their value type ---
void device.updateDeviceData({ restColor: '0,0,255', breathInColor: '255,0,128' });
void device.updateDeviceData({ resetColors: true });
void device.updateDeviceData({ reboot: true });

// @ts-expect-error restColor does not accept a boolean value
void device.updateDeviceData({ restColor: true });
// @ts-expect-error resetColors does not accept a string value
void device.updateDeviceData({ resetColors: 'yes' });

// --- Read-only and unknown attributes are rejected ---
// @ts-expect-error breathsPerMin is read-only
void device.updateDeviceData({ breathsPerMin: 12.5 });
// @ts-expect-error bpmTrend is read-only
void device.updateDeviceData({ bpmTrend: 'up' });
// @ts-expect-error unknown attribute
void device.updateDeviceData({ doesNotExist: 'foo' });
