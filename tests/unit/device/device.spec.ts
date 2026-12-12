import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { Type } from '@sinclair/typebox';
import type { TObject, TSchema } from '@sinclair/typebox';
import Device, { DeviceEvent } from '../../../src/device/device.js';
import type { DeviceAttributeValues, UpdateHandlers } from '../../../src/device/device.js';
import DeviceState from '../../../src/device/deviceState.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import JsonSchemaValidatorFactory from '../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../../../src/schemaValidation/JsonSchemaValidator.js';
import { registerAttributeSchemaKeywords } from '../../../src/device/attribute/attributeSchemaKeywords.js';
import { listProperty, readOnlyProperty } from '../../../src/device/attribute/attributeSchema.js';

type Handler = Mock<(value: unknown) => Promise<void>>;

class SchemaTestDevice extends Device {
    public readonly handlers: Record<string, Handler> = {};

    public readonly refreshed = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    public readonly closed = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    /** All validators the device created, in order. */
    public readonly validators: JsonSchemaValidator<TSchema>[];

    public readonly log: Logger;

    public constructor(schema: TObject, data: DeviceAttributeValues) {
        const ajv = new Ajv2020({ allErrors: true, strict: true });
        registerAttributeSchemaKeywords(ajv);
        const validatorFactory = new JsonSchemaValidatorFactory(ajv);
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

        super(
            { deviceId: DeviceId.create('foo'), deviceName: 'Foo', provider: 'dummy', connectedSince: new Date(), controllable: true },
            schema,
            data,
            validatorFactory,
            {},
            new EventEmitter(),
            logger,
        );

        this.validators = validators;
        this.log = log;
    }

    public get schema(): TObject {
        return this.dataSchema;
    }

    /** Registers a handler storing the value, like a device does after its command succeeded. */
    public handle(key: string, before: (value: unknown) => Promise<void> | void = () => {}): Handler {
        const handler: Handler = vi.fn(async (value: unknown) => {
            await before(value);
            this.data[key] = value;
        });
        this.handlers[key] = handler;

        return handler;
    }

    public store(key: string, value: unknown): void {
        this.data[key] = value;
    }

    public switchSchema(schema: TObject): void {
        this.setSchema(schema);
    }

    public push(operation: () => Promise<void> | void): void {
        this.enqueue(operation);
    }

    public markAsFailed(): void {
        this.state = DeviceState.error;
    }

    protected override updateHandlers(): UpdateHandlers<TObject> {
        return this.handlers;
    }

    protected override async doClose(): Promise<void> {
        await this.closed();
    }

    protected override async doRefresh(): Promise<void> {
        await this.refreshed();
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
                deviceData: { level: 2, name: 'b', battery: 50 },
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
                deviceData: { level: 1, name: 'b', battery: 50 },
                applied: ['/name'],
                errors: [{ path: '/level', reason: 'invalid', message: 'must be <= 10' }],
            });
        });

        it('reports writes to read-only attributes', async () => {
            const device = new SchemaTestDevice(schema, { level: 1, name: 'a', battery: 50 });
            device.handle('level');

            const result = await device.updateDeviceData({ battery: 10 });

            expect(result.errors).toStrictEqual([{ path: '/battery', reason: 'invalid', message: 'must not be written (read-only)' }]);
            expect(result.deviceData).toStrictEqual({ level: 1, name: 'a', battery: 50 });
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
                expect(result).toStrictEqual({ deviceData: { group: { level: 2, battery: 50 } }, applied: ['/group'], errors: [] });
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

        function createSwitchingDevice(schema: TObject, data: DeviceAttributeValues): SchemaTestDevice {
            const device = new SchemaTestDevice(schema, data);
            device.handle('mode', (mode) => {
                if (mode === 2) {
                    device.store('pwm', 50);
                }

                device.switchSchema(mode === 2 ? withPwm : withoutPwm);
            });
            device.handle('pwm');

            return device;
        }

        it('checks the next attribute against the schema the previous handler switched to', async () => {
            const device = createSwitchingDevice(withoutPwm, { mode: 1 });

            const result = await device.updateDeviceData({ pwm: 70, mode: 2 });

            expect(result).toStrictEqual({ deviceData: { mode: 2, pwm: 70 }, applied: ['/mode', '/pwm'], errors: [] });
            expect(device.schema).toBe(withPwm);
        });

        it('reports an attribute the schema after the previous handler does not have', async () => {
            const device = createSwitchingDevice(withPwm, { mode: 2, pwm: 50 });

            const result = await device.updateDeviceData({ mode: 1, pwm: 70 });

            expect(result).toStrictEqual({
                deviceData: { mode: 1 },
                applied: ['/mode'],
                errors: [{ path: '/pwm', reason: 'invalid', message: 'is not an attribute of the device' }],
            });
        });

        it('drops stored values the new schema does not know', async () => {
            const device = createSwitchingDevice(withPwm, { mode: 2, pwm: 50 });

            await device.updateDeviceData({ mode: 1 });

            expect(device.getDeviceData()).toStrictEqual({ mode: 1 });
        });

        it('keeps data not matching the schema, as the device has applied it, and warns', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.store('pwm', 50); });

            const result = await device.updateDeviceData({ mode: 2 });

            expect(result).toStrictEqual({ deviceData: { mode: 2, pwm: 50 }, applied: ['/mode'], errors: [] });
            expect(device.log.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Device data does not match the schema'));
        });

        it('keeps the schema and its validator when the schema set is equal by content', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.switchSchema(Type.Object({ mode: Type.Integer() }, { additionalProperties: false })); });

            await device.updateDeviceData({ mode: 2 });

            expect(device.schema).toBe(withoutPwm);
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

            expect(device.schema).toBe(withPwm);
            expect(device.getDeviceData()).toStrictEqual({ mode: 2 });
            expect(device.log.warn).toHaveBeenCalledOnce();
        });

        it('keeps the previous schema and logs an error if the new one can not be compiled', async () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });
            device.handle('mode', () => { device.switchSchema(Type.Object({ mode: Type.Integer() }, { unknownKeyword: true })); });

            const result = await device.updateDeviceData({ mode: 2 });

            expect(result.applied).toStrictEqual(['/mode']);
            expect(device.schema).toBe(withoutPwm);
            expect(device.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not switch to the new schema'), expect.any(Error));
        });

        it('warns when the schema is set outside of a handler, refresh or enqueued operation', () => {
            const device = new SchemaTestDevice(withoutPwm, { mode: 1 });

            device.switchSchema(withPwm);

            expect(device.log.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Schema set outside'));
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

    describe('enqueue', () => {
        const schema = Type.Object({ level: Type.Integer({ maximum: 10 }) });

        it('runs the operation after the running update and emits one refresh event', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const running = deferred();
            device.handle('level', async () => running.promise);
            const events: string[] = [];
            device.on(DeviceEvent.deviceRefreshed, () => events.push(`refreshed:${String(device.getDeviceData().level)}`));

            const update = device.updateDeviceData({ level: 2 });
            await vi.waitFor(() => expect(device.handlers.level).toHaveBeenCalledOnce());
            device.push(() => { device.store('level', 3); });
            await Promise.resolve();

            expect(device.getDeviceData()).toStrictEqual({ level: 1 });

            running.resolve();
            await update;
            await vi.waitFor(() => expect(events).toStrictEqual(['refreshed:2', 'refreshed:3']));
        });

        it('logs a failing operation and keeps running the following ones', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });

            device.push(() => { throw new Error('broken message'); });
            device.push(() => { device.store('level', 3); });

            await vi.waitFor(() => expect(device.getDeviceData()).toStrictEqual({ level: 3 }));
            expect(device.log.error).toHaveBeenCalledWith('Queued operation failed: broken message', expect.any(Error));
        });

        it('skips the operation when the device is closing', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const operation = vi.fn();

            const close = device.close();
            device.push(operation);
            await close;
            await Promise.resolve();

            expect(operation).not.toHaveBeenCalled();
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

        it('restores the previous state after an update', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            device.handle('level');
            device.markAsFailed();

            await device.updateDeviceData({ level: 2 });

            expect(device.getState).toBe(DeviceState.error);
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
});
