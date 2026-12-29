import { describe, it, expect, vi } from 'vitest';
import { Type } from '@sinclair/typebox';
import GenericVirtualDeviceFactory from '../../../../../src/device/protocol/virtual/genericVirtualDeviceFactory.js';
import DisplayVirtualDeviceLogic from '../../../../../src/device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import DateFactory from '../../../../../src/factory/dateFactory.js';
import EventEmitterFactory from '../../../../../src/factory/eventEmitterFactory.js';
import KnownDevice from '../../../../../src/settings/knownDevice.js';
import DeviceFactory from '../../../../../src/device/deviceFactory.js';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';
import { createLogger } from './createVirtualDevice.js';
import type { JsonObject } from '../../../../../src/types.js';

const testConfigSchema = Type.Object({
    prefix: Type.String(),
});

describe('GenericVirtualDeviceFactory', () => {
    function createFactory(logic = new DisplayVirtualDeviceLogic()): { factory: GenericVirtualDeviceFactory, configs: string[] } {
        const configs: string[] = [];
        const factory = new GenericVirtualDeviceFactory(
            new DeviceFactory(new DateFactory(), new EventEmitterFactory(), createValidatorFactory(), createLogger()),
            createValidatorFactory(),
            createLogger(),
        )
            .addLogic('test', testConfigSchema, (config) => {
                configs.push(config.prefix);

                return logic;
            });

        return { factory, configs };
    }

    function knownDevice(type = 'test', config: JsonObject = { prefix: 'my' }): KnownDevice {
        return new KnownDevice(DeviceId.create('device-id'), 'device name', type, 'virtual', config);
    }

    it('creates the device hosting the logic of the known device type, with its config', async () => {
        const { factory, configs } = createFactory();

        const device = await factory.create(knownDevice(), 'virtual');

        expect(configs).toStrictEqual(['my']);
        expect(device.getDeviceName).toBe('device name');
        expect(device.getDeviceData()).toStrictEqual({ content: '' });
    });

    it('rejects a config not matching the config schema of the device type', async () => {
        const { factory } = createFactory();

        await expect(factory.create(knownDevice('test', { prefix: 1 }), 'virtual')).rejects.toThrow('Config for device is not valid');
    });

    it('rejects an unknown device type', async () => {
        const { factory } = createFactory();

        await expect(factory.create(knownDevice('other'), 'virtual')).rejects.toThrow("Unknown virtual device type 'other'");
    });

    it('rejects if the logic can not be created', async () => {
        const { factory } = createFactory();
        factory.addLogic('failing', testConfigSchema, async () => Promise.reject(new Error('not started')));

        await expect(factory.create(knownDevice('failing'), 'virtual')).rejects.toThrow('not started');
    });

    it('closes the logic and rejects if the device can not be created', async () => {
        const logic = new DisplayVirtualDeviceLogic();
        vi.spyOn(logic, 'getAttributes').mockImplementation(() => { throw new Error('broken'); });
        const close = vi.spyOn(logic, 'close');
        const { factory } = createFactory(logic);

        await expect(factory.create(knownDevice(), 'virtual')).rejects.toThrow('broken');
        expect(close).toHaveBeenCalledOnce();
    });

    it('rejects a second logic for the same type', () => {
        const { factory } = createFactory();

        expect(() => factory.addLogic('test', testConfigSchema, () => new DisplayVirtualDeviceLogic()))
            .toThrow("There is already a logic for virtual devices of type 'test'");
    });
});
