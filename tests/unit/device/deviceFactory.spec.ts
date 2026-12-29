import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import DeviceFactory from '../../../src/device/deviceFactory.js';
import KnownDevice from '../../../src/settings/knownDevice.js';
import DateFactory from '../../../src/factory/dateFactory.js';
import type DeviceReadableTransport from '../../../src/device/transport/deviceReadableTransport.js';
import EventEmitterFactory from '../../../src/factory/eventEmitterFactory.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import DisplayVirtualDeviceLogic from '../../../src/device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import ClassToPlainSerializer from '../../../src/serialization/classToPlainSerializer.js';
import type Logger from '../../../src/logging/Logger.js';
import { createValidatorFactory } from '../schemaValidation/createValidatorFactory.js';

describe('DeviceFactory', () => {
    const knownDevice = new KnownDevice(DeviceId.create('display-1'), 'My Display', 'display', 'virtual');

    function createFactory(): DeviceFactory {
        const logger = mock<Logger>();
        logger.child.mockReturnValue(logger);

        return new DeviceFactory(new DateFactory(), new EventEmitterFactory(), createValidatorFactory(), logger);
    }

    it('creates the device of the known device, hosting the logic', () => {
        const device = createFactory().create(knownDevice, 'someProvider', new DisplayVirtualDeviceLogic());

        expect(device.getDeviceId).toBe(knownDevice.id);
        expect(device.getDeviceName).toBe('My Display');
        expect(device.getProvider).toBe('someProvider');
        expect(device.getDeviceData()).toStrictEqual({ content: '' });
    });

    it('passes the transport on to the device', () => {
        const transport = mock<DeviceReadableTransport>();
        transport.getInfo.mockReturnValue({ type: 'serial', port: '/dev/ttyUSB0' });

        const device = createFactory().create(knownDevice, 'someProvider', new DisplayVirtualDeviceLogic(), transport);

        expect(new ClassToPlainSerializer().transform(device)).toHaveProperty('transport', { type: 'serial', port: '/dev/ttyUSB0' });
    });
});
