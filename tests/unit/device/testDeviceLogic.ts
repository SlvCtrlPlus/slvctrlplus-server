import { EventEmitter } from 'events';
import { vi } from 'vitest';
import type { TObject } from '@sinclair/typebox';
import type { AnyDeviceLogic, DeviceAttributeValues, DeviceLogicEventEmitter, DeviceAttributes, DeviceNotifications } from '../../../src/device/logic/deviceLogic.js';

type Handler = (value: unknown) => Promise<void>;

/** A logic whose state and handlers are set by the test. */
export default class TestDeviceLogic implements AnyDeviceLogic {
    public readonly type = 'test';

    public readonly info = {};

    public readonly events: DeviceLogicEventEmitter<DeviceNotifications> = new EventEmitter();

    public attributes: DeviceAttributes;

    public readonly handlers: Record<string, Handler> = {};

    public readonly poll = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    public readonly close = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    public constructor(schema: TObject, values: DeviceAttributeValues) {
        this.attributes = { schema, values };
    }

    public async probe(): Promise<boolean> {
        return Promise.resolve(true);
    }

    public getAttributes(): DeviceAttributes {
        return this.attributes;
    }

    public updateHandlers(): Record<string, Handler> {
        return this.handlers;
    }
}
