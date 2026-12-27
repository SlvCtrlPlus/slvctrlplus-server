import { expectTypeOf } from 'vitest';
import type Zc95DeviceLogic from '../../../../src/device/protocol/zc95/zc95DeviceLogic.js';
import type { Zc95AttributesSchema, Zc95AttributeValues } from '../../../../src/device/protocol/zc95/zc95AttributesSchema.js';
import type { AnyDeviceLogic, DeviceUpdate } from '../../../../src/device/logic/deviceLogic.js';

declare const logic: Zc95DeviceLogic;
declare function update(update: DeviceUpdate<Zc95AttributesSchema>): void;

expectTypeOf(logic).toExtend<AnyDeviceLogic>();

// --- the state has the data of all states of the device ---
const { values } = logic.getState();
expectTypeOf(values).toEqualTypeOf<Zc95AttributeValues>();

// --- patternAttributes narrows the data to the started states ---
if ('patternAttributes' in values) {
    expectTypeOf(values.patternAttributes).toEqualTypeOf<Record<string, number>>();
}

// --- updates of each state are accepted ---
update({ powerChannels: { 1: 50 } });
update({ patternStarted: true, patternAttributes: { 5: 1 } });
update({ patternStarted: false });

// @ts-expect-error powerChannels only exist while a pattern is started
update({ patternStarted: false, powerChannels: { 1: 5 } });
// @ts-expect-error patternAttributes only exist while a pattern is started
update({ patternStarted: false, patternAttributes: { 5: 1 } });
// @ts-expect-error unknown power channel
update({ powerChannels: { 7: 5 } });
