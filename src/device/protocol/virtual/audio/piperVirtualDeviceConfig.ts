import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';

export const piperVirtualDeviceConfigSchema = Type.Object({
    binary: Type.Optional(Type.String()),
    model: Type.String(),
}, {
    additionalProperties: false,
});

type PiperVirtualDeviceConfigSchema = typeof piperVirtualDeviceConfigSchema;

export type PiperVirtualDeviceConfig = Static<PiperVirtualDeviceConfigSchema>;
