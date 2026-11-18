import { describe, it, expect, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import GenericVirtualDeviceFactory from '../../../../../src/device/protocol/virtual/genericVirtualDeviceFactory.js';
import GenericVirtualDeviceLogicFactory from '../../../../../src/device/protocol/virtual/genericVirtualDeviceLogicFactory.js';
import VirtualDeviceLogic from '../../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import type { VirtualDeviceSetup } from '../../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import { strProperty } from '../../../../../src/device/attribute/attributeSchema.js';
import DateFactory from '../../../../../src/factory/dateFactory.js';
import EventEmitterFactory from '../../../../../src/factory/eventEmitterFactory.js';
import KnownDevice from '../../../../../src/settings/knownDevice.js';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import Logger from '../../../../../src/logging/Logger.js';
import type JsonSchemaValidatorFactory from '../../../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../../../../../src/schemaValidation/JsonSchemaValidator.js';

function createMockValidatorFactory(): JsonSchemaValidatorFactory {
    const mockValidator = mock<JsonSchemaValidator<TSchema>>();
    mockValidator.validate.mockReturnValue(true);
    mockValidator.getValidationErrors.mockReturnValue([]);
    const factory = mock<JsonSchemaValidatorFactory>();
    factory.create.mockReturnValue(mockValidator);
    return factory;
}

const testAttributesSchema = Type.Object({
    label: strProperty({ label: 'Label' }),
});

const openLogic = vi.fn<() => Promise<void>>();

class TestVirtualDeviceLogic extends VirtualDeviceLogic<typeof testAttributesSchema> {
    public constructor() {
        super({});
    }

    public override async open(): Promise<void> {
        return openLogic();
    }

    public configureDevice(): VirtualDeviceSetup<typeof testAttributesSchema> {
        return { schema: testAttributesSchema, data: { label: 'initial' } };
    }
}

describe('GenericVirtualDeviceFactory', () => {

    function createFactory(): GenericVirtualDeviceFactory {
        const logger = mock<Logger>();

        return new GenericVirtualDeviceFactory(
            new DateFactory(),
            new EventEmitterFactory(),
            createMockValidatorFactory(),
            logger,
        ).addLogicFactory(GenericVirtualDeviceLogicFactory.from(TestVirtualDeviceLogic, logger), Type.Object({}));
    }

    const knownDevice = new KnownDevice(DeviceId.create('device-id'), 'device name', 'test', 'virtual');

    it('opens the logic before creating the device', async () => {
        openLogic.mockResolvedValueOnce();

        const device = await createFactory().create(knownDevice, 'virtual');

        expect(openLogic).toHaveBeenCalledTimes(1);
        expect(device.getDeviceData()).toStrictEqual({ label: 'initial' });
    });

    it('fails to create the device if the logic cannot be opened', async () => {
        openLogic.mockRejectedValueOnce(new Error('cannot open'));

        await expect(createFactory().create(knownDevice, 'virtual')).rejects.toThrow('cannot open');
    });
});
