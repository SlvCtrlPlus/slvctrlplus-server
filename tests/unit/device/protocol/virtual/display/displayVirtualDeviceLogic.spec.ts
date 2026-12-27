import { describe, it, expect } from 'vitest';
import DisplayVirtualDeviceLogic from '../../../../../../src/device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import { createVirtualDevice } from '../createVirtualDevice.js';

describe('DisplayVirtualDeviceLogic', () => {
    it('returns content that has been set', async () => {
        const device = await createVirtualDevice(new DisplayVirtualDeviceLogic());

        const result = await device.updateDeviceData({ content: 'hello world' });

        expect(result.applied).toStrictEqual(['/content']);
        expect(device.getDeviceData().content).toBe('hello world');
    });

    it('is not polled', async () => {
        const device = await createVirtualDevice(new DisplayVirtualDeviceLogic());

        expect(device.getRefreshInterval).toBeUndefined();
    });
});
