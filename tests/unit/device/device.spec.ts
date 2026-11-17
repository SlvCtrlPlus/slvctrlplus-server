import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import Device from '../../../src/device/device.js';
import type { DeviceAttributeValues, DeviceDataApplyError, DeviceDataSchema, DeviceDataUpdate } from '../../../src/device/device.js';
import DeviceDataValidationError from '../../../src/device/deviceDataValidationError.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import type JsonSchemaValidatorFactory from '../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../../../src/schemaValidation/JsonSchemaValidator.js';
import { boolProperty, intProperty, readOnlyProperty } from '../../../src/device/attribute/attributeSchema.js';

class SchemaTestDevice extends Device {
    public readonly applied = vi.fn<(update: DeviceDataUpdate<DeviceAttributeValues>) => void>();

    public constructor(schema: DeviceDataSchema<DeviceAttributeValues>, data: DeviceAttributeValues) {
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

    protected override async applyDeviceData(update: DeviceDataUpdate<DeviceAttributeValues>): Promise<DeviceDataApplyError[]> {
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
});
