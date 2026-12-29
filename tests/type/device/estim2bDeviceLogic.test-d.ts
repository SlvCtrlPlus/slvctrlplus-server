import { expectTypeOf } from 'vitest';
import type EStim2bDeviceLogic from '../../../src/device/protocol/estim2b/estim2bDeviceLogic.js';
import type { EStim2bMode } from '../../../src/device/protocol/estim2b/estim2bProtocol.js';
import type { EStim2bAttributeValues } from '../../../src/device/protocol/estim2b/estim2bAttributesSchema.js';
import type { Mutable } from '../../../src/types.js';
import type { AnyDeviceLogic } from '../../../src/device/logic/deviceLogic.js';

declare const logic: EStim2bDeviceLogic;

// --- Attribute values ---
expectTypeOf<EStim2bAttributeValues['mode']>().toEqualTypeOf<EStim2bMode>();
expectTypeOf<EStim2bAttributeValues['channelALevel']>().toEqualTypeOf<number>();
expectTypeOf<EStim2bAttributeValues['highPowerMode']>().toEqualTypeOf<boolean>();
expectTypeOf<EStim2bAttributeValues['batteryStatus']>().toEqualTypeOf<'mains' | 'full' | 'medium' | 'low' | 'critical'>();
expectTypeOf(logic.getAttributes().values).toEqualTypeOf<Mutable<EStim2bAttributeValues>>();

// --- One handler per writable attribute, with its value type; none for read-only ones ---
expectTypeOf(logic.updateHandlers()).toEqualTypeOf<{
    mode: (value: EStim2bMode) => Promise<void>;
    channelALevel: (value: number) => Promise<void>;
    channelBLevel: (value: number) => Promise<void>;
    pulseFrequency: (value: number) => Promise<void>;
    pulsePwm: (value: number) => Promise<void>;
    highPowerMode: (value: boolean) => Promise<void>;
}>();

expectTypeOf(logic).toExtend<AnyDeviceLogic>();
