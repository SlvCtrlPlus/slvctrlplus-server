import type GenericVirtualDeviceFactory from '../../../../src/device/protocol/virtual/genericVirtualDeviceFactory.js';
import TtsVirtualDeviceLogic from '../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceLogic.js';
import RandomGeneratorVirtualDeviceLogic from '../../../../src/device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceLogic.js';
import { ttsVirtualDeviceConfigSchema } from '../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceConfig.js';
import { randomGeneratorVirtualDeviceConfigSchema } from '../../../../src/device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceConfig.js';
import { EventEmitter } from 'events';

declare const factory: GenericVirtualDeviceFactory;

// matching config schema (voice: optional string) for the TTS logic: compiles
factory.addLogic('tts', ttsVirtualDeviceConfigSchema, (config, logger) => new TtsVirtualDeviceLogic(config, logger));

// @ts-expect-error mismatched config schema (voice) does not match the random generator's config (min/max)
factory.addLogic('randomGenerator', ttsVirtualDeviceConfigSchema, config => new RandomGeneratorVirtualDeviceLogic(config, new EventEmitter()));

factory.addLogic('randomGenerator', randomGeneratorVirtualDeviceConfigSchema, config => new RandomGeneratorVirtualDeviceLogic(config, new EventEmitter()));
