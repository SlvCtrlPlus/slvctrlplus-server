import { expectTypeOf } from 'vitest';
import type Zc95DeviceLogic from '../../../../src/device/protocol/zc95/zc95DeviceLogic.js';
import type { Zc95AttributeValues } from '../../../../src/device/protocol/zc95/zc95AttributesSchema.js';
import type { AnyDeviceLogic } from '../../../../src/device/logic/deviceLogic.js';

declare const logic: Zc95DeviceLogic;

expectTypeOf(logic).toExtend<AnyDeviceLogic>();

// --- the state has the data of all states of the device ---
const { values } = logic.getAttributes();
expectTypeOf(values).toEqualTypeOf<Zc95AttributeValues>();

// --- patternAttributes narrows the data to the started states ---
if ('patternAttributes' in values) {
    expectTypeOf(values.patternAttributes).toEqualTypeOf<Record<string, number>>();
}

// --- objects may be sent partially ---
const handlers = logic.updateHandlers();
void handlers.powerChannels({ 1: 50 });
void handlers.patternAttributes({ 5: 1 });

// @ts-expect-error unknown power channel
void handlers.powerChannels({ 7: 5 });
// @ts-expect-error wrong value type
void handlers.powerChannels({ 1: 'high' });
