import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TObject, TSchema } from '@sinclair/typebox';
import Device, { DeviceEvent } from '../../../src/device/device.js';
import type { DeviceAttributes } from '../../../src/device/logic/deviceLogic.js';
import DeviceState from '../../../src/device/deviceState.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import type JsonSchemaValidator from '../../../src/schemaValidation/JsonSchemaValidator.js';
import { createValidatorFactory } from '../schemaValidation/createValidatorFactory.js';
import TestDeviceLogic from './testDeviceLogic.js';
import { listProperty, readOnlyProperty } from '../../../src/device/attribute/attributeSchema.js';

type Handler = Mock<(value: unknown) => Promise<void>>;

class TestTransport {
    public readonly getInfo = vi.fn(() => ({ type: 'test' }));

    public readonly close = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    private readonly closeCallbacks: (() => void | Promise<void>)[] = [];

    public onClose(callback: () => void | Promise<void>): void {
        this.closeCallbacks.push(callback);
    }

    /** Like a serial port being unplugged. */
    public async closedByDevice(): Promise<void> {
        for (const callback of this.closeCallbacks) {
            await callback();
        }
    }
}

class SchemaTestDevice extends Device {
    public readonly handlers: Record<string, Handler> = {};

    /** Called when the logic is polled. */
    public readonly refreshed: Mock<() => Promise<void>>;

    /** Called when the logic is closed. */
    public readonly closed: Mock<() => Promise<void>>;

    /** All validators the device created, in order. */
    public readonly validators: JsonSchemaValidator<TSchema>[];

    public readonly log: Logger;

    public readonly testLogic: TestDeviceLogic;

    public constructor(schema: TObject, data: DeviceAttributes['values'], transport?: TestTransport) {
        const validatorFactory = createValidatorFactory();
        const validators: JsonSchemaValidator<TSchema>[] = [];
        const create = validatorFactory.create.bind(validatorFactory);
        vi.spyOn(validatorFactory, 'create').mockImplementation((validatedSchema) => {
            const validator = create(validatedSchema);
            vi.spyOn(validator, 'dispose');
            validators.push(validator);

            return validator;
        });

        const log = mock<Logger>();
        const logger = mock<Logger>();
        logger.child.mockReturnValue(log);
        const logic = new TestDeviceLogic(schema, data);

        super(
            { deviceId: DeviceId.create('foo'), deviceName: 'Foo', provider: 'dummy', connectedSince: new Date() },
            logic,
            validatorFactory,
            new EventEmitter(),
            logger,
            transport,
        );

        this.testLogic = logic;
        this.refreshed = logic.poll;
        this.closed = logic.close;
        this.validators = validators;
        this.log = log;
    }

    public get currentSchema(): TObject {
        return this.attributes.schema;
    }

    /** Registers a handler storing the value, like a logic does after its command succeeded. */
    public handle(key: string, before: (value: unknown) => Promise<void> | void = () => {}): Handler {
        const handler: Handler = vi.fn(async (value: unknown) => {
            await before(value);
            this.store(key, value);
        });
        this.handlers[key] = handler;
        this.testLogic.handlers[key] = handler;

        return handler;
    }

    /** Changes the data of the logic. */
    public store(key: string, value: unknown): void {
        this.testLogic.attributes.values[key] = value;
    }

    /** Changes the schema of the logic. */
    public switchSchema(schema: TObject): void {
        this.testLogic.attributes.schema = schema;
    }

    /** Lets the logic report a change, like after a message of the hardware. */
    public reportChange(): void {
        this.testLogic.events.emit('attributesChanged');
    }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve: () => void = () => {};
    const promise = new Promise<void>((res) => {
        resolve = res;
    });

    return { promise, resolve };
}

describe('Device', () => {
    describe('updateDeviceData', () => {
        const schema = Type.Object({
            level: Type.Integer({ minimum: 0, maximum: 10 }),
            name: Type.String(),
            battery: readOnlyProperty(Type.Integer()),
        }, { additionalProperties: false });

        it('applies the attributes in handler order', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });
            const calls: string[] = [];
            device.handle('level', () => { calls.push('level'); });
            device.handle('name', () => { calls.push('name'); });

            const result = await device.updateDeviceData({ name: 'b', level: 2 });

            expect(calls).toStrictEqual(['level', 'name']);
            expect(result).toStrictEqual({
                values: { level: 2, name: 'b', battery: 50 },
                applied: ['/level', '/name'],
                errors: [],
            });
        });

        it('reports an invalid value without sending it and applies the other attributes', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });
            const level = device.handle('level');
            device.handle('name');

            const result = await device.updateDeviceData({ level: 11, name: 'b' });

            expect(level).not.toHaveBeenCalled();
            expect(result).toStrictEqual({
                values: { level: 1, name: 'b', battery: 50 },
                applied: ['/name'],
                errors: [{ path: '/level', reason: 'invalid', message: 'must be <= 10' }],
            });
        });

        it('reports writes to read-only attributes', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });
            device.handle('level');

            const result = await device.updateDeviceData({ battery: 10 });

            expect(result.errors).toStrictEqual([{ path: '/battery', reason: 'invalid', message: 'must not be written (read-only)' }]);
            expect(result.values).toStrictEqual({ level: 1, name: 'a', battery: 50 });
        });

        it('reports attributes the device does not have', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });

            const result = await device.updateDeviceData({ unknown: 1 });

            expect(result.errors).toStrictEqual([{ path: '/unknown', reason: 'invalid', message: 'is not an attribute of the device' }]);
        });

        it('reports a value that is not one of the choices with one error', async () => {
            const listSchema = Type.Object({
                mode: listProperty(Type.Integer(), { choices: [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }] }),
            });
            const device = new SchemaTestDevice(listSchema, { mode: 1 });
            device.handle('mode');

            const result = await device.updateDeviceData({ mode: 3 });

            expect(result.errors).toStrictEqual([{ path: '/mode', reason: 'invalid', message: 'must match exactly one schema in oneOf' }]);
        });

        it('reports attributes of the object prototype as not attributes of the device', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });

            const result = await device.updateDeviceData({ toString: 1 });

            expect(result.errors).toStrictEqual([{ path: '/toString', reason: 'invalid', message: 'is not an attribute of the device' }]);
        });

        it('warns about initial data not matching the schema', () => {
            const device = new SchemaTestDevice(schema, { level: 11, name: 'a', battery: 50 });

            expect(device.log.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Device data does not match the schema'));
        });

        it('reports the attributes whose turn comes after a close started without sending them', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });
            const running = deferred();
            device.handle('level', async () => running.promise);
            const name = device.handle('name');

            const update = device.updateDeviceData({ level: 2, name: 'b' });
            await vi.waitFor(() => expect(device.handlers.level).toHaveBeenCalledOnce());
            const close = device.close();
            running.resolve();

            expect((await update).errors).toStrictEqual([{ path: '/name', reason: 'failed', message: 'not sent, the device is closing' }]);
            expect(name).not.toHaveBeenCalled();
            await close;
        });

        it('reports a failing handler and applies the other attributes', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });
            device.handle('level', () => { throw new Error('no response'); });
            device.handle('name');

            const result = await device.updateDeviceData({ level: 2, name: 'b' });

            expect(result.applied).toStrictEqual(['/name']);
            expect(result.errors).toStrictEqual([{ path: '/level', reason: 'failed', message: 'no response' }]);
        });

        describe('nested attributes', () => {
            const nestedSchema = Type.Object({
                group: Type.Object({
                    level: Type.Integer({ maximum: 10 }),
                    battery: readOnlyProperty(Type.Integer()),
                }, { additionalProperties: false }),
            });

            it('validates a nested value merged onto the stored one', async () => {
                const device = new SchemaTestDevice(nestedSchema, { group: { level: 1, battery: 50 } });
                const group = device.handle('group');
                group.mockImplementation(async (value) => {
                    const stored = device.getDeviceData().group;
                    device.store('group', typeof stored === 'object' && typeof value === 'object' ? { ...stored, ...value } : value);
                });

                const result = await device.updateDeviceData({ group: { level: 2 } });

                expect(group).toHaveBeenCalledWith({ level: 2 });
                expect(result).toStrictEqual({ values: { group: { level: 2, battery: 50 } }, applied: ['/group'], errors: [] });
            });

            it('reports invalid nested values with their path', async () => {
                const device = new SchemaTestDevice(nestedSchema, { group: { level: 1, battery: 50 } });
                const group = device.handle('group');

                const result = await device.updateDeviceData({ group: { level: 11 } });

                expect(group).not.toHaveBeenCalled();
                expect(result.errors).toStrictEqual([{ path: '/group/level', reason: 'invalid', message: 'must be <= 10' }]);
            });

            it('applies a nested value although another stored value of the object does not match the schema', async () => {
                const device = new SchemaTestDevice(nestedSchema, { group: { level: 50, battery: 50 } });
                device.handle('group');

                const result = await device.updateDeviceData({ group: { level: 2 } });

                expect(result.errors).toStrictEqual([]);
                expect(result.applied).toStrictEqual(['/group']);
            });

            it('does not report a nested value missing in the stored data', async () => {
                const schemaWithName = Type.Object({
                    group: Type.Object({ level: Type.Integer(), name: Type.String() }, { additionalProperties: false }),
                });
                const device = new SchemaTestDevice(schemaWithName, { group: { level: 1 } });
                device.handle('group');

                const result = await device.updateDeviceData({ group: { level: 2 } });

                expect(result.errors).toStrictEqual([]);
            });

            it('reports unknown nested attributes with their path', async () => {
                const device = new SchemaTestDevice(nestedSchema, { group: { level: 1, battery: 50 } });
                device.handle('group');

                const result = await device.updateDeviceData({ group: { unknown: 1 } });

                expect(result.errors).toStrictEqual([{ path: '/group/unknown', reason: 'invalid', message: 'is not an attribute of the device' }]);
            });

            it('reports writes to nested read-only attributes', async () => {
                const device = new SchemaTestDevice(nestedSchema, { group: { level: 1, battery: 50 } });
                const group = device.handle('group');

                const result = await device.updateDeviceData({ group: { battery: 10 } });

                expect(group).not.toHaveBeenCalled();
                expect(result.errors).toStrictEqual([{ path: '/group/battery', reason: 'invalid', message: 'must not be written (read-only)' }]);
            });
        });
    });

    describe('schema changes', () => {
        const withoutPwm = Type.Object({ mode: Type.Integer() }, { additionalProperties: false });
        const withPwm = Type.Object({ mode: Type.Integer(), pwm: Type.Integer({ maximum: 100 }) }, { additionalProperties: false });

        function createSwitchingDevice(schema: TObject, data: DeviceAttributes['values']): SchemaTestDevice {
            const device = new SchemaTestDevice(schema, data);
            device.handle('mode', (mode) => {
                if (mode === 2) {
                    device.store('pwm', 50);
                } else {
                    delete device.testLogic.attributes.values.pwm;
                }

                device.switchSchema(mode === 2 ? withPwm : withoutPwm);
            });
            device.handle('pwm');

            return device;
        }

        it('checks the next attribute against the schema the previous handler switched to', async () => {
            const device = createSwitchingDevice(withoutPwm, { mode: 1 });

            const result = await device.updateDeviceData({ pwm: 70, mode: 2 });

            expect(result).toStrictEqual({ values: { mode: 2, pwm: 70 }, applied: ['/mode', '/pwm'], errors: [] });
            expect(device.currentSchema).toBe(withPwm);
        });

        it('reports an attribute the schema after the previous handler does not have', async () => {
            const device = createSwitchingDevice(withPwm, { mode: 2, pwm: 50 });

            const result = await device.updateDeviceData({ mode: 1, pwm: 70 });

            expect(result).toStrictEqual({
                values: { mode: 1 },
                applied: ['/mode'],
                errors: [{ path: '/pwm', reason: 'invalid', message: 'is not an attribute of the device' }],
            });
        });

        it('keeps data not matching the schema, as the device has applied it, and warns', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.store('pwm', 50); });

            const result = await device.updateDeviceData({ mode: 2 });

            expect(result).toStrictEqual({ values: { mode: 2, pwm: 50 }, applied: ['/mode'], errors: [] });
            expect(device.log.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Device data does not match the schema'));
        });

        it('keeps its validator when the new schema is equal by content', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.switchSchema(Type.Object({ mode: Type.Integer() }, { additionalProperties: false })); });

            await device.updateDeviceData({ mode: 2 });

            expect(device.validators).toHaveLength(1);
        });

        it('disposes the validator of the previous schema', async () => {
            const device = createSwitchingDevice(withoutPwm, { mode: 1 });

            await device.updateDeviceData({ mode: 2 });

            expect(device.validators).toHaveLength(2);
            expect(device.validators[0]?.dispose).toHaveBeenCalledOnce();
            expect(device.validators[1]?.dispose).not.toHaveBeenCalled();
        });

        it('switches to the schema also if the data does not match it, and warns', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.switchSchema(withPwm); });

            await device.updateDeviceData({ mode: 2 });

            expect(device.currentSchema).toBe(withPwm);
            expect(device.getDeviceData()).toStrictEqual({ mode: 2 });
            expect(device.log.warn).toHaveBeenCalledOnce();
        });

        it('keeps the previous validator and logs an error if the new schema can not be compiled', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.switchSchema(Type.Object({ mode: Type.Integer() }, { unknownKeyword: true })); });

            const result = await device.updateDeviceData({ mode: 2 });

            expect(result.applied).toStrictEqual(['/mode']);
            expect(device.validators[0]?.dispose).not.toHaveBeenCalled();
            expect(device.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not switch to the new schema'), expect.any(Error));
        });

        it('disposes the validator when the device is closed', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });

            await device.close();

            expect(device.validators[0]?.dispose).toHaveBeenCalledOnce();
        });
    });

    describe('refresh', () => {
        const schema = Type.Object({ level: Type.Integer({ maximum: 10 }) });

        it('stores the refreshed data and emits one refresh event', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            device.refreshed.mockImplementation(async () => { device.store('level', 2); });
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);

            await device.refresh();

            expect(device.getDeviceData()).toStrictEqual({ level: 2 });
            expect(refreshed).toHaveBeenCalledOnce();
        });

        it('keeps refreshed data not matching the schema and warns once until it matches again', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            device.refreshed.mockImplementation(async () => { device.store('level', 11); });

            await device.refresh();
            await device.refresh();

            expect(device.getDeviceData()).toStrictEqual({ level: 11 });
            expect(device.log.warn).toHaveBeenCalledOnce();

            device.refreshed.mockImplementationOnce(async () => { device.store('level', 1); });
            await device.refresh();
            await device.refresh();

            expect(device.log.warn).toHaveBeenCalledTimes(2);
        });

        it('keeps changes of a failed refresh and emits a refresh event', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            device.refreshed.mockImplementation(async () => {
                device.store('level', 2);
                throw new Error('no response');
            });
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);

            await expect(device.refresh()).rejects.toThrow('no response');

            expect(device.getDeviceData()).toStrictEqual({ level: 2 });
            expect(refreshed).toHaveBeenCalledOnce();
        });
    });

    describe('changes reported by the logic', () => {
        const schema = Type.Object({ level: Type.Integer({ maximum: 10 }), battery: Type.Integer() });

        it('are visible right away, but announced after the running update with their own refresh event', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, battery: 50 });
            const running = deferred();
            device.handle('level', async () => running.promise);
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);

            const update = device.updateDeviceData({ level: 2 });
            await vi.waitFor(() => expect(device.handlers.level).toHaveBeenCalledOnce());
            device.store('battery', 40);
            device.reportChange();
            await Promise.resolve();

            expect(device.getDeviceData()).toStrictEqual({ level: 1, battery: 40 });
            expect(refreshed).not.toHaveBeenCalled();

            running.resolve();
            await update;
            await vi.waitFor(() => expect(refreshed).toHaveBeenCalledTimes(2));
            expect(device.getDeviceData()).toStrictEqual({ level: 2, battery: 40 });
        });

        it('log an error if they can not be handled, following ones still are', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, battery: 50 });
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);
            vi.spyOn(device.testLogic, 'getAttributes').mockImplementationOnce(() => { throw new Error('broken state'); });

            device.reportChange();
            device.reportChange();

            await vi.waitFor(() => expect(refreshed).toHaveBeenCalledOnce());
            expect(device.log.error).toHaveBeenCalledExactlyOnceWith('Could not handle a change of the device: broken state', expect.any(Error));
        });

        it('are skipped when the device is closing', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, battery: 50 });
            const refreshed = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshed);

            const close = device.close();
            device.reportChange();
            await close;
            await new Promise(resolve => setImmediate(resolve));

            expect(refreshed).not.toHaveBeenCalled();
        });
    });

    describe('queue', () => {
        const schema = Type.Object({ level: Type.Integer() });

        it('applies updates one after the other', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            const level = device.handle('level');
            level.mockImplementationOnce(async () => first.promise);

            const firstUpdate = device.updateDeviceData({ level: 2 });
            const secondUpdate = device.updateDeviceData({ level: 3 });
            await vi.waitFor(() => expect(level).toHaveBeenCalledTimes(1));

            expect(device.getState).toBe(DeviceState.busy);

            first.resolve();
            await Promise.all([firstUpdate, secondUpdate]);

            expect(level).toHaveBeenNthCalledWith(1, 2);
            expect(level).toHaveBeenNthCalledWith(2, 3);
            expect(device.getState).toBe(DeviceState.ready);
        });

        it('keeps the closing state of a close started during an update', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            const level = device.handle('level', async () => first.promise);

            const update = device.updateDeviceData({ level: 2 });
            await vi.waitFor(() => expect(level).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();
            await update;

            expect(device.getState).toBe(DeviceState.closing);
            await close;
            expect(device.getState).toBe(DeviceState.closed);
        });

        it('closes the device only after the running update is done', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            const level = device.handle('level', async () => first.promise);
            const events: string[] = [];
            device.on(DeviceEvent.deviceRefreshed, () => events.push('refreshed'));
            device.on(DeviceEvent.deviceDisconnected, () => events.push('disconnected'));

            const update = device.updateDeviceData({ level: 2 });
            await vi.waitFor(() => expect(level).toHaveBeenCalledTimes(1));
            const close = device.close();
            await Promise.resolve();

            expect(device.closed).not.toHaveBeenCalled();

            first.resolve();
            await Promise.all([update, close]);

            expect(device.closed).toHaveBeenCalledOnce();
            expect(events).toStrictEqual(['refreshed', 'disconnected']);
        });

        it('rejects all queued updates without applying them when closed', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            const level = device.handle('level');
            level.mockImplementationOnce(async () => first.promise);

            const running = device.updateDeviceData({ level: 2 });
            const queued = [3, 4, 5].map(async value => device.updateDeviceData({ level: value }));
            await vi.waitFor(() => expect(level).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();

            await running;
            const results = await Promise.allSettled(queued);
            await close;

            expect(results.map(result => result.status)).toStrictEqual(['rejected', 'rejected', 'rejected']);
            expect(level).toHaveBeenCalledOnce();
            expect(device.closed).toHaveBeenCalledOnce();
        });

        it('rejects updates whose turn comes after the device was closed', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            const level = device.handle('level');
            level.mockImplementationOnce(async () => first.promise);

            const firstUpdate = device.updateDeviceData({ level: 2 });
            const secondUpdate = device.updateDeviceData({ level: 3 });
            await vi.waitFor(() => expect(level).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();

            await firstUpdate;
            await expect(secondUpdate).rejects.toThrow('Cannot update device as it is closed or closing');
            expect(level).toHaveBeenCalledTimes(1);
            await close;
        });

        it('applies an update started during a refresh only after the refresh is done', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const level = device.handle('level');
            const refresh = deferred();
            device.refreshed.mockReturnValueOnce(refresh.promise);

            const refreshing = device.refresh();
            await vi.waitFor(() => expect(device.refreshed).toHaveBeenCalledTimes(1));
            const update = device.updateDeviceData({ level: 2 });
            await Promise.resolve();

            expect(level).not.toHaveBeenCalled();

            refresh.resolve();
            await Promise.all([refreshing, update]);

            expect(level).toHaveBeenCalledWith(2);
        });

        it('rejects refreshes whose turn comes after the device was closed', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            device.handle('level', async () => first.promise);

            const update = device.updateDeviceData({ level: 2 });
            const refreshing = device.refresh();
            await vi.waitFor(() => expect(device.handlers.level).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();

            await update;
            await expect(refreshing).rejects.toThrow('Cannot refresh device as it is closed or closing');
            expect(device.refreshed).not.toHaveBeenCalled();
            await close;
        });
    });

    describe('transport', () => {
        it('closes the transport after the device closed', async () => {
            const transport = new TestTransport();
            const device = new SchemaTestDevice(Type.Object({}), {}, transport);
            const calls: string[] = [];
            device.closed.mockImplementation(async () => { calls.push('device'); });
            transport.close.mockImplementation(async () => { calls.push('transport'); });

            await device.close();

            expect(calls).toStrictEqual(['device', 'transport']);
            expect(device.getState).toBe(DeviceState.closed);
        });

        it('closes the transport also when closing the device fails', async () => {
            const transport = new TestTransport();
            const device = new SchemaTestDevice(Type.Object({}), {}, transport);
            device.closed.mockRejectedValue(new Error('cannot close'));

            await expect(device.close()).rejects.toThrow('cannot close');

            expect(transport.close).toHaveBeenCalledOnce();
            expect(device.getState).toBe(DeviceState.closed);
        });

        it('closes the device when the transport closes', async () => {
            const transport = new TestTransport();
            const device = new SchemaTestDevice(Type.Object({}), {}, transport);
            const disconnected = new Promise<void>((resolve) => {
                device.on(DeviceEvent.deviceDisconnected, () => { resolve(); });
            });

            await transport.closedByDevice();
            await disconnected;

            expect(device.closed).toHaveBeenCalledOnce();
            expect(device.getState).toBe(DeviceState.closed);
        });
    });
});
