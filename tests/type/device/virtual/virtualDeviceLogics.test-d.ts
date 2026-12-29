import { expectTypeOf } from 'vitest';
import type { AnyDeviceLogic } from '../../../../src/device/logic/deviceLogic.js';
import type TtsVirtualDeviceLogic from '../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceLogic.js';
import type RandomGeneratorVirtualDeviceLogic from '../../../../src/device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceLogic.js';
import type DisplayVirtualDeviceLogic from '../../../../src/device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import type PiperVirtualDeviceLogic from '../../../../src/device/protocol/virtual/audio/piperVirtualDeviceLogic.js';

// --- State and handlers are typed by the schema of each logic ---
declare const tts: TtsVirtualDeviceLogic;

expectTypeOf(tts.getAttributes().values).toEqualTypeOf<{ speaking: boolean; queueLength: number; text?: string; queuing: boolean }>();
// read-only attributes get no handler
expectTypeOf(tts.updateHandlers()).toEqualTypeOf<{ text: (value: string) => Promise<void>; queuing: (value: boolean) => Promise<void> }>();

declare const randomGenerator: RandomGeneratorVirtualDeviceLogic;

expectTypeOf(randomGenerator.getAttributes().values.value).toEqualTypeOf<number>();
expectTypeOf(randomGenerator.updateHandlers()).toEqualTypeOf<{}>();

// Piper shares attribute names with TTS, but is a distinct attribute set
declare const piper: PiperVirtualDeviceLogic;
expectTypeOf(piper.getAttributes().values).toEqualTypeOf<{ text?: string; queuing: boolean }>();

declare const display: DisplayVirtualDeviceLogic;
expectTypeOf(display.getAttributes().values).toEqualTypeOf<{ content: string }>();
expectTypeOf(display.updateHandlers()).toEqualTypeOf<{ content: (value: string) => Promise<void> }>();

// --- The core device takes every logic ---
expectTypeOf(tts).toExtend<AnyDeviceLogic>();
expectTypeOf(randomGenerator).toExtend<AnyDeviceLogic>();
expectTypeOf(piper).toExtend<AnyDeviceLogic>();
expectTypeOf(display).toExtend<AnyDeviceLogic>();
