import { expectTypeOf } from 'vitest';
import type { TObject } from '@sinclair/typebox';
import type VirtualDevice from '../../../../src/device/protocol/virtual/virtualDevice.js';
import type { AnyVirtualDevice } from '../../../../src/device/protocol/virtual/virtualDevice.js';
import type { AnyDevice } from '../../../../src/device/device.js';
import type { ExtractConfig, ExtractSchema } from '../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import type GenericVirtualDeviceLogicFactory from '../../../../src/device/protocol/virtual/genericVirtualDeviceLogicFactory.js';
import type TtsVirtualDeviceLogic from '../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceLogic.js';
import type RandomGeneratorVirtualDeviceLogic from '../../../../src/device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceLogic.js';
import type DisplayVirtualDeviceLogic from '../../../../src/device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import type PiperVirtualDeviceLogic from '../../../../src/device/protocol/virtual/audio/piperVirtualDeviceLogic.js';
import type { PiperVirtualDeviceConfig } from '../../../../src/device/protocol/virtual/audio/piperVirtualDeviceConfig.js';
import type { TtsVirtualDeviceConfig } from '../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceConfig.js';
import type { RandomGeneratorVirtualDeviceConfig } from '../../../../src/device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceConfig.js';
import type { NoDeviceConfig } from '../../../../src/device/deviceConfig.js';
import type Logger from '../../../../src/logging/Logger.js';

type IsWidenedToTObject<T> = TObject extends T ? true : false;

// --- The logic's concrete schema and config are extracted (not widened) ---
expectTypeOf<IsWidenedToTObject<ExtractSchema<TtsVirtualDeviceLogic>>>().toEqualTypeOf<false>();
expectTypeOf<IsWidenedToTObject<ExtractSchema<RandomGeneratorVirtualDeviceLogic>>>().toEqualTypeOf<false>();
expectTypeOf<ExtractConfig<TtsVirtualDeviceLogic>>().toEqualTypeOf<TtsVirtualDeviceConfig>();
expectTypeOf<ExtractConfig<RandomGeneratorVirtualDeviceLogic>>().toEqualTypeOf<RandomGeneratorVirtualDeviceConfig>();
expectTypeOf<ExtractConfig<DisplayVirtualDeviceLogic>>().toEqualTypeOf<NoDeviceConfig>();
expectTypeOf<ExtractConfig<PiperVirtualDeviceLogic>>().toEqualTypeOf<PiperVirtualDeviceConfig>();

// --- Attribute types flow through VirtualDevice<TLogic> ---
declare const tts: VirtualDevice<TtsVirtualDeviceLogic>;

expectTypeOf(tts.getDeviceData()).toEqualTypeOf<{ readonly speaking: boolean; readonly queueLength: number; text?: string; queuing: boolean }>();

void tts.updateDeviceData({ text: 'hi', queuing: true });
// @ts-expect-error read-only attributes can't be written by clients
void tts.updateDeviceData({ speaking: true });
// @ts-expect-error unknown attribute
void tts.updateDeviceData({ foo: 1 });
// @ts-expect-error wrong value type
void tts.updateDeviceData({ queuing: 'yes' });

// the logic may write read-only attributes of its own device
tts.setDeviceState({ speaking: true, queueLength: 2 });
// @ts-expect-error wrong value type
tts.setDeviceState({ speaking: 1 });

declare const randomGenerator: VirtualDevice<RandomGeneratorVirtualDeviceLogic>;

expectTypeOf(randomGenerator.getDeviceData().value).toEqualTypeOf<number>();
// @ts-expect-error read-only attributes can't be written by clients
void randomGenerator.updateDeviceData({ value: 3 });

// Piper shares attribute names with TTS, but is a distinct attribute set
declare const piper: VirtualDevice<PiperVirtualDeviceLogic>;
expectTypeOf(piper.getDeviceData()).toEqualTypeOf<{ text?: string; queuing: boolean }>();
// @ts-expect-error piper has no speaking attribute
void piper.updateDeviceData({ speaking: true });

declare const display: VirtualDevice<DisplayVirtualDeviceLogic>;
expectTypeOf(display.getDeviceData()).toEqualTypeOf<{ content: string }>();
void display.updateDeviceData({ content: 'hello' });

// --- The generic logic factory infers the concrete logic and its config ---
declare const logger: Logger;
declare const factoryClass: typeof GenericVirtualDeviceLogicFactory;
declare const ttsCtor: typeof TtsVirtualDeviceLogic;
declare const randomGeneratorCtor: typeof RandomGeneratorVirtualDeviceLogic;

const ttsFactory = factoryClass.from(ttsCtor, logger);
expectTypeOf(ttsFactory).toEqualTypeOf<GenericVirtualDeviceLogicFactory<TtsVirtualDeviceLogic>>();
expectTypeOf(ttsFactory.create).parameter(0).toEqualTypeOf<TtsVirtualDeviceConfig>();

const randomGeneratorFactory = factoryClass.from(randomGeneratorCtor, logger);
// @ts-expect-error config of another logic is rejected
randomGeneratorFactory.create({ voice: 'x' });

// --- Type-erasure boundaries still accept concrete virtual devices ---
expectTypeOf(tts).toExtend<AnyVirtualDevice>();
expectTypeOf(tts).toExtend<AnyDevice>();
expectTypeOf(randomGenerator).toExtend<AnyDevice>();
