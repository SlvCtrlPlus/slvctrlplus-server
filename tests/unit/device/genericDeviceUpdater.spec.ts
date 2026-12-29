import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import GenericDeviceUpdater from '../../../src/device/genericDeviceUpdater.js';
import type Device from '../../../src/device/device.js';
import type { DeviceUpdateResult } from '../../../src/device/device.js';
import type Logger from '../../../src/logging/Logger.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import DeviceClosedError from '../../../src/device/deviceClosedError.js';
import DeviceState from '../../../src/device/deviceState.js';

describe('GenericDeviceUpdater', () => {
    const failed: DeviceUpdateResult = { values: {}, applied: [], errors: [{ path: '/level', reason: 'failed', message: 'no response' }] };
    const invalid: DeviceUpdateResult = { values: {}, applied: [], errors: [{ path: '/level', reason: 'invalid', message: 'must be <= 10' }] };

    function createUpdater(): { updater: GenericDeviceUpdater, log: Logger, device: Device } {
        const log = mock<Logger>();
        const logger = mock<Logger>();
        logger.child.mockReturnValue(log);
        const device = mock<Device>({ getDeviceId: DeviceId.create('device') });

        return { updater: new GenericDeviceUpdater(logger), log, device };
    }

    it('warns after every 10th update with a failed attribute', async () => {
        const { updater, log, device } = createUpdater();
        device.updateDeviceData = async () => Promise.resolve(failed);

        for (let i = 0; i < 10; i++) {
            await updater.update(device, { level: 1 });
        }

        expect(log.warn).toHaveBeenCalledWith(`Device ${device.getDeviceId} has 10 failed update attempts`);
    });

    it('does not count updates with only invalid attributes as failed', async () => {
        const { updater, log, device } = createUpdater();
        device.updateDeviceData = async () => Promise.resolve(invalid);

        for (let i = 0; i < 10; i++) {
            await updater.update(device, { level: 11 });
        }

        expect(log.warn).not.toHaveBeenCalledWith(expect.stringContaining('failed update attempts'));
    });

    it('does not count attributes not sent because the device started closing as failed', async () => {
        const { updater, log, device } = createUpdater();
        device.updateDeviceData = async () => Promise.resolve(failed);
        Object.defineProperty(device, 'getState', { value: DeviceState.closing });

        for (let i = 0; i < 10; i++) {
            await updater.update(device, { level: 1 });
        }

        expect(log.warn).not.toHaveBeenCalledWith(expect.stringContaining('failed update attempts'));
    });

    it('neither logs nor counts updates of a closed device as failed', async () => {
        const { updater, log, device } = createUpdater();
        device.updateDeviceData = async () => Promise.reject(new DeviceClosedError('Cannot update device as it is closed or closing'));

        for (let i = 0; i < 10; i++) {
            await expect(updater.update(device, { level: 1 })).rejects.toThrow(DeviceClosedError);
        }

        expect(log.error).not.toHaveBeenCalled();
        expect(log.warn).not.toHaveBeenCalled();
    });
});
