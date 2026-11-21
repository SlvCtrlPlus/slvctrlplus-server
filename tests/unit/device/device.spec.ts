import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import Device, { applyDeviceDataHandlers, DeviceEvent } from '../../../src/device/device.js';
import type { DeviceAttributeValues, DeviceDataApplyError, DeviceDataUpdate, DeviceSchema } from '../../../src/device/device.js';
import DeviceDataValidationError from '../../../src/device/deviceDataValidationError.js';
import DeviceState from '../../../src/device/deviceState.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import type JsonSchemaValidatorFactory from '../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../../../src/schemaValidation/JsonSchemaValidator.js';
import { boolProperty, intProperty, readOnlyProperty } from '../../../src/device/attribute/attributeSchema.js';

class SchemaTestDevice extends Device<DeviceSchema> {
    public readonly applied = vi.fn<(update: DeviceDataUpdate<DeviceSchema>) => Promise<void>>(async () => Promise.resolve());

    public readonly validators: MockProxy<JsonSchemaValidator<TSchema>>[];

    public constructor(schema: DeviceSchema, data: DeviceAttributeValues) {
        const validators: MockProxy<JsonSchemaValidator<TSchema>>[] = [];
        const validatorFactory = mock<JsonSchemaValidatorFactory>();
        validatorFactory.create.mockImplementation(() => {
            const validator = mock<JsonSchemaValidator<TSchema>>();
            validator.validate.mockReturnValue(true);
            validators.push(validator);

            return validator;
        });

        const logger = mock<Logger>();
        logger.child.mockReturnValue(mock<Logger>());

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
    }

    public replaceSchema(schema: DeviceSchema): void {
        this.updateAttributesSchema(schema);
    }

    public readonly closed = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    public readonly refreshed = vi.fn<() => Promise<void>>(async () => Promise.resolve());

    public markAsFailed(): void {
        this.state = DeviceState.error;
    }

    protected override async applyDeviceData(update: DeviceDataUpdate<DeviceSchema>): Promise<DeviceDataApplyError[]> {
        await this.applied(update);

        return [];
    }

    protected override async doClose(): Promise<void> {
        await this.closed();
    }

    protected override async doRefresh(): Promise<void> {
        await this.refreshed();
    }
}

describe('Device', () => {
    describe('updateDeviceData', () => {
        const flatSchema = Type.Object({
            level: intProperty({ label: 'Level' }),
            battery: readOnlyProperty(intProperty({ label: 'Battery' })),
        });

        it('applies updates to writable attributes', async () => {
            const device = new SchemaTestDevice(flatSchema, { level: 1, battery: 50 });

            await device.updateDeviceData({ level: 2 });

            expect(device.applied).toHaveBeenCalledWith({ level: 2 });
        });

        it('rejects writes to read-only attributes without applying anything', async () => {
            const device = new SchemaTestDevice(flatSchema, { level: 1, battery: 50 });

            const result = device.updateDeviceData({ level: 2, battery: 10 });

            await expect(result).rejects.toThrow(DeviceDataValidationError);
            await expect(result).rejects.toMatchObject({
                validationErrors: [{ path: '/battery', message: 'must not be written (read-only)' }],
            });
            expect(device.applied).not.toHaveBeenCalled();
        });

        it('rejects writes to nested read-only attributes', async () => {
            const schema = Type.Object({
                group: Type.Object({
                    level: intProperty({ label: 'Level' }),
                    battery: readOnlyProperty(intProperty({ label: 'Battery' })),
                }),
            });
            const device = new SchemaTestDevice(schema, { group: { level: 1, battery: 50 } });

            await expect(device.updateDeviceData({ group: { battery: 10 } })).rejects.toMatchObject({
                validationErrors: [{ path: '/group/battery' }],
            });
            expect(device.applied).not.toHaveBeenCalled();
        });

        it('rejects writes to read-only attributes of a union schema branch', async () => {
            const schema = Type.Union([
                Type.Object({ started: Type.Literal(false) }),
                Type.Object({ started: Type.Literal(true), running: readOnlyProperty(boolProperty({ label: 'Running' })) }),
            ]);
            const device = new SchemaTestDevice(schema, { started: true, running: false });

            await expect(device.updateDeviceData({ running: true })).rejects.toMatchObject({
                validationErrors: [{ path: '/running' }],
            });
            expect(device.applied).not.toHaveBeenCalled();
        });
    });

    describe('updateDeviceData queue', () => {
        const schema = Type.Object({ level: intProperty({ label: 'Level' }) });

        function deferred(): { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } {
            let resolve: () => void = () => {};
            let reject: (e: Error) => void = () => {};
            const promise = new Promise<void>((res, rej) => {
                resolve = res;
                reject = rej;
            });

            return { promise, resolve, reject };
        }

        it('applies updates one after the other', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            device.applied.mockReturnValueOnce(first.promise);

            const firstUpdate = device.updateDeviceData({ level: 2 });
            const secondUpdate = device.updateDeviceData({ level: 3 });
            await vi.waitFor(() => expect(device.applied).toHaveBeenCalledTimes(1));

            expect(device.getState).toBe(DeviceState.busy);

            first.resolve();
            await Promise.all([firstUpdate, secondUpdate]);

            expect(device.applied).toHaveBeenNthCalledWith(1, { level: 2 });
            expect(device.applied).toHaveBeenNthCalledWith(2, { level: 3 });
            expect(device.getState).toBe(DeviceState.ready);
        });

        it('applies the next update after a failed one', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            device.applied.mockRejectedValueOnce(new Error('apply failed'));

            const firstUpdate = device.updateDeviceData({ level: 2 });
            const secondUpdate = device.updateDeviceData({ level: 3 });

            await expect(firstUpdate).rejects.toThrow('apply failed');
            await expect(secondUpdate).resolves.toMatchObject({ errors: [] });
            expect(device.applied).toHaveBeenCalledTimes(2);
        });

        it('restores the previous state after an update', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            device.markAsFailed();

            await device.updateDeviceData({ level: 2 });

            expect(device.getState).toBe(DeviceState.error);
        });

        it('keeps the closing state of a close started during an update', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            device.applied.mockReturnValueOnce(first.promise);

            const update = device.updateDeviceData({ level: 2 });
            await vi.waitFor(() => expect(device.applied).toHaveBeenCalledTimes(1));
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
            device.applied.mockReturnValueOnce(first.promise);
            const events: string[] = [];
            device.on(DeviceEvent.deviceRefreshed, () => events.push('refreshed'));
            device.on(DeviceEvent.deviceDisconnected, () => events.push('disconnected'));

            const update = device.updateDeviceData({ level: 2 });
            await vi.waitFor(() => expect(device.applied).toHaveBeenCalledTimes(1));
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
            device.applied.mockReturnValueOnce(first.promise);

            const running = device.updateDeviceData({ level: 2 });
            const queued = [3, 4, 5].map(async level => device.updateDeviceData({ level }));
            await vi.waitFor(() => expect(device.applied).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();

            await running;
            const results = await Promise.allSettled(queued);
            await close;

            expect(results.map(result => result.status)).toStrictEqual(['rejected', 'rejected', 'rejected']);
            expect(device.applied).toHaveBeenCalledOnce();
            expect(device.closed).toHaveBeenCalledOnce();
        });

        it('rejects updates whose turn comes after the device was closed', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            device.applied.mockReturnValueOnce(first.promise);

            const firstUpdate = device.updateDeviceData({ level: 2 });
            const secondUpdate = device.updateDeviceData({ level: 3 });
            await vi.waitFor(() => expect(device.applied).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();

            await firstUpdate;
            await expect(secondUpdate).rejects.toThrow('Cannot update device as it is closed or closing');
            expect(device.applied).toHaveBeenCalledTimes(1);
            await close;
        });

        it('applies an update started during a refresh only after the refresh is done', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const refresh = deferred();
            device.refreshed.mockReturnValueOnce(refresh.promise);

            const refreshing = device.refresh();
            await vi.waitFor(() => expect(device.refreshed).toHaveBeenCalledTimes(1));
            const update = device.updateDeviceData({ level: 2 });
            await Promise.resolve();

            expect(device.applied).not.toHaveBeenCalled();

            refresh.resolve();
            await Promise.all([refreshing, update]);

            expect(device.applied).toHaveBeenCalledWith({ level: 2 });
        });

        it('rejects refreshes whose turn comes after the device was closed', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });
            const first = deferred();
            device.applied.mockReturnValueOnce(first.promise);

            const update = device.updateDeviceData({ level: 2 });
            const refreshing = device.refresh();
            await vi.waitFor(() => expect(device.applied).toHaveBeenCalledTimes(1));
            const close = device.close();
            first.resolve();

            await update;
            await expect(refreshing).rejects.toThrow('Cannot refresh device as it is closed or closing');
            expect(device.refreshed).not.toHaveBeenCalled();
            await close;
        });
    });

    describe('schema validator lifecycle', () => {
        const schema = Type.Object({ level: intProperty({ label: 'Level' }) });

        it('disposes the previous validator when the schema is replaced', () => {
            const device = new SchemaTestDevice(schema, { level: 1 });

            device.replaceSchema(Type.Object({ level: intProperty({ label: 'Level' }) }));

            expect(device.validators).toHaveLength(2);
            expect(device.validators[0]?.dispose).toHaveBeenCalledOnce();
            expect(device.validators[1]?.dispose).not.toHaveBeenCalled();
        });

        it('disposes the validator when the device is closed', async () => {
            const device = new SchemaTestDevice(schema, { level: 1 });

            await device.close();

            expect(device.validators[0]?.dispose).toHaveBeenCalledOnce();
        });
    });

    describe('applyDeviceDataHandlers', () => {
        type Update = { first?: number; second?: string; third?: boolean };

        it('runs the handlers of the attributes in the update in handler order', async () => {
            const calls: string[] = [];
            const update: Update = { third: true, first: 1 };

            const errors = await applyDeviceDataHandlers(update, {
                first: async value => { calls.push(`first:${value}`); },
                second: async value => { calls.push(`second:${value}`); },
                third: async value => { calls.push(`third:${String(value)}`); },
            });

            expect(calls).toStrictEqual(['first:1', 'third:true']);
            expect(errors).toStrictEqual([]);
        });

        it('collects handler errors with the attribute path and keeps applying the other attributes', async () => {
            const third = vi.fn(async () => {});
            const update: Update = { first: 1, second: 'x', third: true };

            const errors = await applyDeviceDataHandlers(update, {
                first: async () => { throw new Error('first failed'); },
                second: async () => { throw 'second failed'; },
                third,
            });

            expect(errors).toStrictEqual([
                { path: '/first', message: 'first failed' },
                { path: '/second', message: 'second failed' },
            ]);
            expect(third).toHaveBeenCalledWith(true);
        });
    });
});
