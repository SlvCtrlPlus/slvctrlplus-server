import { beforeEach, describe, it, expect, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import GenericVirtualDeviceFactory from '../../../../../src/device/protocol/virtual/genericVirtualDeviceFactory.js';
import GenericVirtualDeviceLogicFactory from '../../../../../src/device/protocol/virtual/genericVirtualDeviceLogicFactory.js';
import VirtualDeviceLogic from '../../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import type { VirtualDeviceSetup, VirtualDeviceUpdateHandlers } from '../../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import { strProperty } from '../../../../../src/device/attribute/attributeSchema.js';
import DateFactory from '../../../../../src/factory/dateFactory.js';
import EventEmitterFactory from '../../../../../src/factory/eventEmitterFactory.js';
import KnownDevice from '../../../../../src/settings/knownDevice.js';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import DeviceState from '../../../../../src/device/deviceState.js';
import Logger from '../../../../../src/logging/Logger.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

const testAttributesSchema = Type.Object({
    label: strProperty({ label: 'Label' }),
});

const openLogic = vi.fn<() => Promise<void>>();
const closeLogic = vi.fn<() => Promise<void>>(async () => Promise.resolve());
const configureLogic = vi.fn<() => VirtualDeviceSetup<typeof testAttributesSchema>>(
    () => ({ schema: testAttributesSchema, data: { label: 'initial' } }),
);

class TestVirtualDeviceLogic extends VirtualDeviceLogic<typeof testAttributesSchema> {
    public constructor() {
        super({});
    }

    public override async open(): Promise<void> {
        return openLogic();
    }

    public override async close(): Promise<void> {
        return closeLogic();
    }

    public configureDevice(): VirtualDeviceSetup<typeof testAttributesSchema> {
        return configureLogic();
    }

    public updateHandlers(): VirtualDeviceUpdateHandlers<typeof testAttributesSchema> {
        return {
            label: async (label, data) => Promise.resolve({ ...data, label }),
        };
    }
}

describe('GenericVirtualDeviceFactory', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    function createFactory(): GenericVirtualDeviceFactory {
        const logger = mock<Logger>();

        return new GenericVirtualDeviceFactory(
            new DateFactory(),
            new EventEmitterFactory(),
            createValidatorFactory(),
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

    it('creates the device in error state if the logic cannot be opened', async () => {
        openLogic.mockRejectedValueOnce(new Error('cannot open'));

        const device = await createFactory().create(knownDevice, 'virtual');

        expect(device.getState).toBe(DeviceState.error);
        expect(device.getDeviceData()).toStrictEqual({ label: 'initial' });
        expect(closeLogic).not.toHaveBeenCalled();
    });

    it('closes the opened logic if the device cannot be created', async () => {
        openLogic.mockResolvedValueOnce();
        configureLogic.mockImplementationOnce(() => {
            throw new Error('cannot configure');
        });

        await expect(createFactory().create(knownDevice, 'virtual')).rejects.toThrow('cannot configure');
        expect(closeLogic).toHaveBeenCalledOnce();
    });

    it('reports the construction error also if closing the logic fails', async () => {
        openLogic.mockResolvedValueOnce();
        closeLogic.mockRejectedValueOnce(new Error('cannot close'));
        configureLogic.mockImplementationOnce(() => {
            throw new Error('cannot configure');
        });

        await expect(createFactory().create(knownDevice, 'virtual')).rejects.toThrow('cannot configure');
    });
});
