import { expectTypeOf } from 'vitest';
import type AiroticDeviceLogic from '../../../src/device/protocol/airotic/airoticDeviceLogic.js';
import type { AiroticAttributeValues } from '../../../src/device/protocol/airotic/airoticAttributesSchema.js';
import type { AnyDeviceLogic } from '../../../src/device/logic/deviceLogic.js';

declare const logic: AiroticDeviceLogic;

// --- Attribute values ---
expectTypeOf<AiroticAttributeValues['restColor']>().toEqualTypeOf<string | undefined>();
expectTypeOf<AiroticAttributeValues['resetColors']>().toEqualTypeOf<boolean | undefined>();
expectTypeOf<AiroticAttributeValues['breathsPerMin']>().toEqualTypeOf<number | undefined>();
expectTypeOf<AiroticAttributeValues['bpmTrend']>().toEqualTypeOf<'up' | 'down' | 'stable' | undefined>();

// --- One handler per writable attribute, with its value type; none for read-only ones ---
expectTypeOf(logic.updateHandlers()).toEqualTypeOf<{
    restColor: (value: string) => Promise<void>;
    breathInColor: (value: string) => Promise<void>;
    resetColors: (value: boolean) => Promise<void>;
    reboot: (value: boolean) => Promise<void>;
}>();

expectTypeOf(logic).toExtend<AnyDeviceLogic>();
