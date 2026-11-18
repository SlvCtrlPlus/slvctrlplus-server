import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import Device, { applyDeviceDataHandlers } from '../../../src/device/device.js';
import type { DeviceAttributeValues, DeviceDataApplyError, DeviceDataUpdate, DeviceSchema } from '../../../src/device/device.js';
import DeviceDataValidationError from '../../../src/device/deviceDataValidationError.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import type JsonSchemaValidatorFactory from '../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../../../src/schemaValidation/JsonSchemaValidator.js';
import { boolProperty, intProperty, readOnlyProperty } from '../../../src/device/attribute/attributeSchema.js';

class SchemaTestDevice extends Device<DeviceSchema> {
    public readonly applied = vi.fn<(update: DeviceDataUpdate<DeviceSchema>) => void>();

    public constructor(schema: DeviceSchema, data: DeviceAttributeValues) {
        const validator = mock<JsonSchemaValidator<TSchema>>();
        validator.validate.mockReturnValue(true);

        const validatorFactory = mock<JsonSchemaValidatorFactory>();
        validatorFactory.create.mockReturnValue(validator);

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
    }

    protected override async applyDeviceData(update: DeviceDataUpdate<DeviceSchema>): Promise<DeviceDataApplyError[]> {
        this.applied(update);

        return Promise.resolve([]);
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
