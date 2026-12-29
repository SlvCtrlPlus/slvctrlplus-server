import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';

type TtsVirtualDeviceConfigSchema = typeof ttsVirtualDeviceConfigSchema;

export const ttsVirtualDeviceConfigSchema = Type.Object({
    voice: Type.Optional(Type.String()),
}, {
    additionalProperties: false,
});

export type TtsVirtualDeviceConfig = Static<TtsVirtualDeviceConfigSchema>;
