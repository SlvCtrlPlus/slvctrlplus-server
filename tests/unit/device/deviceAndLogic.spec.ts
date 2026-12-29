import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TObject } from '@sinclair/typebox';
import Device from '../../../src/device/device.js';
import { DeviceEvent } from '../../../src/device/device.js';
import type { AnyDeviceLogic, DeviceLogic, DeviceLogicEventEmitter, DeviceAttributes, UpdateHandlers } from '../../../src/device/logic/deviceLogic.js';
import type { JsonObject } from '../../../src/types.js';
import DeviceState from '../../../src/device/deviceState.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import type Logger from '../../../src/logging/Logger.js';
import ClassToPlainSerializer from '../../../src/serialization/classToPlainSerializer.js';
import { readOnlyProperty } from '../../../src/device/attribute/attributeSchema.js';
import type DeviceReadableTransport from '../../../src/device/transport/deviceReadableTransport.js';
import AttributesValidator from '../../../src/device/attribute/attributesValidator.js';
import { createValidatorFactory } from '../schemaValidation/createValidatorFactory.js';

const normalSchema = Type.Object({
    level: Type.Integer({ minimum: 0, maximum: 10 }),
    boost: Type.Boolean(),
    battery: readOnlyProperty(Type.Integer()),
}, { additionalProperties: false });

const boostSchema = Type.Object({
    level: Type.Integer({ minimum: 0, maximum: 100 }),
    boost: Type.Boolean(),
    battery: readOnlyProperty(Type.Integer()),
}, { additionalProperties: false });

type TestNotifications = { alarm: JsonObject };

class TestLogic implements DeviceLogic<TObject, TestNotifications> {
    public readonly type = 'test';

    public readonly info = { deviceModel: 'model', fwVersion: '1.2.3' };

    public readonly events: DeviceLogicEventEmitter<TestNotifications>;

    public readonly pollInterval = 250;

    public attributes: DeviceAttributes = { schema: normalSchema, values: { level: 1, boost: false, battery: 90 } };

    public readonly calls: string[] = [];

    public readonly poll = vi.fn(async () => {
        this.attributes.values.battery = 80;

        return Promise.resolve();
    });

    public readonly closed = vi.fn(async () => {
        this.calls.push('close');

        return Promise.resolve();
    });

    /** `boost` before `level`, so a level sent together with the boost is checked against the boost schema. */
    public readonly handlers = {
        boost: vi.fn(async (boost: unknown) => {
            this.calls.push('boost');
            this.attributes = { schema: boost === true ? boostSchema : normalSchema, values: { ...this.attributes.values, boost } };

            return Promise.resolve();
        }),
        level: vi.fn(async (level: unknown) => {
            this.calls.push('level');
            this.attributes.values.level = level;

            return Promise.resolve();
        }),
    };

    public constructor(events: DeviceLogicEventEmitter<TestNotifications>) {
        this.events = events;
    }

    public getAttributes(): DeviceAttributes {
        return this.attributes;
    }

    public updateHandlers(): UpdateHandlers<TObject> {
        return this.handlers;
    }

    public async close(): Promise<void> {
        return this.closed();
    }

    public push(values: DeviceAttributes['values']): void {
        this.attributes = { ...this.attributes, values };
        this.events.emit('attributesChanged');
    }

    public failWith(reason: string): void {
        this.events.emit('failure', reason);
    }

    public recovered(): void {
        this.events.emit('recovery');
    }

    public alarm(): void {
        this.events.emit('notification', { type: 'alarm', data: { level: 'high' } });
    }
}

class TestTransport implements DeviceReadableTransport {
    public readonly onReceive = vi.fn();

    public readonly isOpen = vi.fn(() => true);

    public readonly getDeviceIdentifier = vi.fn(() => 'test');

    public readonly getInfo = vi.fn(() => ({ type: 'test', rssi: -50 }));

    public readonly onClose = vi.fn();

    private infoChangeCallback: (() => void) | undefined;

    public readonly close: () => Promise<void>;

    public constructor(calls: string[]) {
        this.close = vi.fn(async () => {
            calls.push('transport close');

            return Promise.resolve();
        });
    }

    public onInfoChange(callback: () => void): void {
        this.infoChangeCallback = callback;
    }

    public changeInfo(): void {
        this.getInfo.mockReturnValue({ type: 'test', rssi: -70 });
        this.infoChangeCallback?.();
    }
}

function createLogic(): TestLogic {
    return new TestLogic(new EventEmitter());
}

function createDevice(logic: TestLogic, transport?: TestTransport): Device {
    const logger = mock<Logger>();
    logger.child.mockReturnValue(mock<Logger>());

    return new Device(
        { deviceId: DeviceId.create('foo'), deviceName: 'Foo', provider: 'dummy', connectedSince: new Date() },
        logic,
        new AttributesValidator(createValidatorFactory(), logger),
        new EventEmitter(),
        logger,
        transport,
    );
}

/** Lets operations queued by the device run (the queue starts each one on a later tick). */
async function flushQueue(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setImmediate(resolve));
    }
}

describe('Device and its logic', () => {
    it('starts with the state of the logic and serializes its type and info', () => {
        const logic = createLogic();
        const device = createDevice(logic);

        const serialized = new ClassToPlainSerializer().transform(device);

        expect(device.getDeviceData()).toEqual({ level: 1, boost: false, battery: 90 });
        expect(serialized).toMatchObject({
            type: 'test',
            info: { deviceModel: 'model', fwVersion: '1.2.3' },
            attributes: {
                schema: { properties: { level: { maximum: 10 } } },
                values: { level: 1, boost: false, battery: 90 },
            },
        });
    });

    it('hosts a logic without events, which only reports through its state', async () => {
        const logic: AnyDeviceLogic = {
            type: 'quiet',
            info: {},
            getAttributes: () => ({ schema: normalSchema, values: { level: 4, boost: false, battery: 50 } }),
            updateHandlers: () => ({}),
            close: async () => Promise.resolve(),
        };
        const logger = mock<Logger>();
        logger.child.mockReturnValue(mock<Logger>());

        const device = new Device(
            { deviceId: DeviceId.create('quiet'), deviceName: 'Quiet', provider: 'dummy', connectedSince: new Date() },
            logic,
            new AttributesValidator(createValidatorFactory(), logger),
            new EventEmitter(),
            logger,
        );
        await device.refresh();

        expect(device.getDeviceData()).toEqual({ level: 4, boost: false, battery: 50 });
    });

    it('always has the current attributes of the logic, but only hands out copies of the values', () => {
        const logic = createLogic();
        const device = createDevice(logic);

        logic.attributes.values.level = 5;
        device.getDeviceData().level = 7;

        expect(device.getDeviceData()).toEqual({ level: 5, boost: false, battery: 90 });
        expect(logic.attributes.values.level).toBe(5);
    });

    describe('updateDeviceData', () => {
        it('runs the handlers in the order of the logic and checks each attribute against the state after the previous one', async () => {
            const logic = createLogic();
            const device = createDevice(logic);

            const result = await device.updateDeviceData({ level: 50, boost: true });

            expect(logic.calls).toEqual(['boost', 'level']);
            expect(result).toEqual({ values: { level: 50, boost: true, battery: 90 }, applied: ['/boost', '/level'], errors: [] });
        });

        it('reports a failed handler and keeps what the logic changed before it failed', async () => {
            const logic = createLogic();
            logic.handlers.level.mockImplementationOnce(async () => {
                logic.attributes.values.battery = 10;

                return Promise.reject(new Error('no response'));
            });
            const device = createDevice(logic);

            const result = await device.updateDeviceData({ level: 3 });

            expect(result).toEqual({
                values: { level: 1, boost: false, battery: 10 },
                applied: [],
                errors: [{ path: '/level', reason: 'failed', message: 'no response' }],
            });
        });

        it('does not call the handler of an invalid value', async () => {
            const logic = createLogic();
            const device = createDevice(logic);

            const result = await device.updateDeviceData({ level: 11 });

            expect(logic.handlers.level).not.toHaveBeenCalled();
            expect(result.errors).toEqual([{ path: '/level', reason: 'invalid', message: 'must be <= 10' }]);
        });
    });

    describe('state pushed by the logic', () => {
        it('is announced', async () => {
            const logic = createLogic();
            const device = createDevice(logic);
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);

            logic.push({ level: 2, boost: false, battery: 70 });
            await flushQueue();

            expect(device.getDeviceData()).toEqual({ level: 2, boost: false, battery: 70 });
            expect(refreshed).toHaveBeenCalledOnce();
        });

        it('does not bring back an outdated state when it was pushed while an update was running', async () => {
            const logic = createLogic();
            const device = createDevice(logic);
            logic.handlers.level.mockImplementationOnce(async (level: unknown) => {
                logic.push({ level: 2, boost: false, battery: 70 });
                logic.attributes = { ...logic.attributes, values: { ...logic.attributes.values, level } };

                return Promise.resolve();
            });

            await device.updateDeviceData({ level: 3 });
            await flushQueue();

            expect(device.getDeviceData()).toEqual({ level: 3, boost: false, battery: 70 });
        });

        it('is not announced after the device closed', async () => {
            const logic = createLogic();
            const device = createDevice(logic);
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);
            await device.close();

            logic.push({ level: 2, boost: false, battery: 70 });
            await flushQueue();

            expect(refreshed).not.toHaveBeenCalled();
        });
    });

    describe('refresh', () => {
        it('polls the logic at its interval', async () => {
            const logic = createLogic();
            const device = createDevice(logic);

            await device.refresh();

            expect(device.getRefreshInterval).toBe(250);
            expect(logic.poll).toHaveBeenCalledOnce();
            expect(device.getDeviceData()).toEqual({ level: 1, boost: false, battery: 80 });
        });
    });

    describe('errors reported by the logic', () => {
        it('fail updates without calling the handlers', async () => {
            const logic = createLogic();
            const device = createDevice(logic);

            logic.failWith('overheated');
            await flushQueue();
            const result = await device.updateDeviceData({ level: 3 });

            expect(device.getState).toBe(DeviceState.error);
            expect(logic.handlers.level).not.toHaveBeenCalled();
            expect(result.errors).toEqual([{ path: '/level', reason: 'failed', message: 'not sent, the device has an error: overheated' }]);
        });

        it('skip refreshes', async () => {
            const logic = createLogic();
            const device = createDevice(logic);

            logic.failWith('overheated');
            await flushQueue();
            await device.refresh();

            expect(logic.poll).not.toHaveBeenCalled();
        });

        it('end when the logic recovers', async () => {
            const logic = createLogic();
            const device = createDevice(logic);

            logic.failWith('overheated');
            logic.recovered();
            await flushQueue();
            const result = await device.updateDeviceData({ level: 3 });

            expect(device.getState).toBe(DeviceState.ready);
            expect(result.applied).toEqual(['/level']);
        });
    });

    it('forwards the notifications of the logic', () => {
        const logic = createLogic();
        const device = createDevice(logic);
        const notified = vi.fn();
        device.on(DeviceEvent.deviceNotification, notified);

        logic.alarm();

        expect(notified).toHaveBeenCalledExactlyOnceWith(device, { type: 'alarm', data: { level: 'high' } });
    });

    it('closes the logic, then the transport', async () => {
        const logic = createLogic();
        const transport = new TestTransport(logic.calls);
        const device = createDevice(logic, transport);

        await device.close();

        expect(logic.calls).toEqual(['close', 'transport close']);
    });

    describe('transport', () => {
        it('is serialized with its info', () => {
            const device = createDevice(createLogic(), new TestTransport([]));

            expect(new ClassToPlainSerializer().transform(device)).toHaveProperty('transport', { type: 'test', rssi: -50 });
        });

        it('is left out for a device without a transport', () => {
            const device = createDevice(createLogic());

            expect(JSON.parse(JSON.stringify(new ClassToPlainSerializer().transform(device)))).not.toHaveProperty('transport');
        });

        it('announces the device when the info of its transport changed', async () => {
            const transport = new TestTransport([]);
            const device = createDevice(createLogic(), transport);
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);

            transport.changeInfo();
            await flushQueue();

            expect(refreshed).toHaveBeenCalledOnce();
            expect(new ClassToPlainSerializer().transform(device)).toHaveProperty('transport', { type: 'test', rssi: -70 });
        });
    });

    it('closes once the logic reports that the device went away, after the running update', async () => {
        const logic = createLogic();
        logic.handlers.level.mockImplementationOnce(async () => {
            logic.events.emit('disconnect');

            return Promise.resolve();
        });
        const device = createDevice(logic);

        const result = await device.updateDeviceData({ level: 3 });
        await flushQueue();

        expect(result.applied).toEqual(['/level']);
        expect(logic.closed).toHaveBeenCalledOnce();
        expect(device.getState).toBe(DeviceState.closed);
    });
});
