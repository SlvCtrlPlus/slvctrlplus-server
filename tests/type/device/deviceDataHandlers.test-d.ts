import { expectTypeOf } from 'vitest';
import type { DeviceDataHandlers } from '../../../src/device/device.js';
import type { EStim2bAttributesSchema } from '../../../src/device/protocol/estim2b/estim2bAttributesSchema.js';
import type { EStim2bMode } from '../../../src/device/protocol/estim2b/estim2bProtocol.js';
import type { Zc95AttributesSchema } from '../../../src/device/protocol/zc95/zc95AttributesSchema.js';

type EStim2bHandlers = DeviceDataHandlers<EStim2bAttributesSchema>;

declare const handler: () => Promise<void>;

// --- One handler per writable attribute, read-only attributes have none ---
expectTypeOf<keyof EStim2bHandlers>()
    .toEqualTypeOf<'mode' | 'channelALevel' | 'channelBLevel' | 'pulseFrequency' | 'pulsePwm' | 'highPowerMode'>();
expectTypeOf<Parameters<EStim2bHandlers['mode']>[0]>().toEqualTypeOf<EStim2bMode>();
expectTypeOf<Parameters<EStim2bHandlers['highPowerMode']>[0]>().toEqualTypeOf<boolean>();

// @ts-expect-error a missing handler is rejected
export const missing: EStim2bHandlers = {
    mode: handler, channelALevel: handler, channelBLevel: handler, pulseFrequency: handler, pulsePwm: handler,
};

export const readOnly: EStim2bHandlers = {
    mode: handler, channelALevel: handler, channelBLevel: handler, pulseFrequency: handler, pulsePwm: handler, highPowerMode: handler,
    // @ts-expect-error read-only attributes have no handler
    batteryStatus: handler,
};

export const wrongType: EStim2bHandlers = {
    mode: handler, channelBLevel: handler, pulseFrequency: handler, pulsePwm: handler, highPowerMode: handler,
    // @ts-expect-error wrong value type
    channelALevel: async (value: string) => { void value; },
};

// --- Union schemas: handlers for the writable attributes of all branches ---
type Zc95Handlers = DeviceDataHandlers<Zc95AttributesSchema>;

expectTypeOf<keyof Zc95Handlers>().toEqualTypeOf<'activePattern' | 'patternStarted' | 'powerChannels' | 'patternAttributes'>();
expectTypeOf<Parameters<Zc95Handlers['patternStarted']>[0]>().toEqualTypeOf<boolean>();
expectTypeOf<Parameters<Zc95Handlers['powerChannels']>[0]>().toExtend<{ 1?: number; 2?: number; 3?: number; 4?: number }>();
