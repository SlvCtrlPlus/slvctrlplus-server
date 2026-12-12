import { describe, it, expect } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { EventEmitter } from 'events';
import VirtualDevice from '../../../../../../src/device/protocol/virtual/virtualDevice.js';
import DisplayVirtualDeviceLogic
    from '../../../../../../src/device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import Logger from '../../../../../../src/logging/Logger.js';
import { DeviceId } from '../../../../../../src/device/deviceId.js';
import { createValidatorFactory } from '../../../../schemaValidation/createValidatorFactory.js';

describe('DisplayVirtualDevice', () => {

    function createDevice(): VirtualDevice<DisplayVirtualDeviceLogic> {
        const virtualDeviceLogic = new DisplayVirtualDeviceLogic({});
        return new VirtualDevice(
            {
                deviceId: DeviceId.create('device-id'),
                deviceName: 'device name',
                provider: 'buttplugIo',
                connectedSince: new Date(),
                controllable: true,
            },
            '1.0.0',
            'device model',
            {},
            virtualDeviceLogic,
            createValidatorFactory(),
            new EventEmitter(),
            mock<Logger>(),
        );
    }

    it('returns content that has been set', async () => {
        const device = createDevice();

        const content = 'hello world';

        await device.updateDeviceData({ content });

        expect(device.getDeviceData().content).toBe(content);
    });

    it('has a refresh rate of 175ms', async () => {
        const device = createDevice();

        expect(device.getRefreshInterval).toBe(175);
    });
});
