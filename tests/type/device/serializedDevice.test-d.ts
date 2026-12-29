import { expectTypeOf } from 'vitest';
import type { SerializedDevice } from '../../../src/device/serializedTypes.js';

declare const device: SerializedDevice;

expectTypeOf(device.type).toEqualTypeOf<string>();
expectTypeOf(device.deviceId).not.toBeUndefined();
expectTypeOf(device.state).not.toBeUndefined();

// what the info has differs per protocol
expectTypeOf(device.info.fwVersion).toEqualTypeOf<string | number | undefined>();
