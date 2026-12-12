import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import DeviceUpdateHandler from '../../../src/socket/deviceUpdateHandler.js';
import type ConnectedDeviceRepository from '../../../src/repository/connectedDeviceRepository.js';
import type DeviceUpdaterInterface from '../../../src/device/updater/deviceUpdaterInterface.js';
import type Logger from '../../../src/logging/Logger.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import DeviceClosedError from '../../../src/device/deviceClosedError.js';
import { createTestDevice } from '../device/testDevice.js';

describe('DeviceUpdateHandler', () => {
    const deviceId = DeviceId.create('device-id');
    const result = { deviceData: {}, applied: ['/foo'], errors: [] };

    let repository: MockProxy<ConnectedDeviceRepository>;
    let updater: MockProxy<DeviceUpdaterInterface>;
    let handler: DeviceUpdateHandler;
    let logger: MockProxy<Logger>;

    beforeEach(() => {
        repository = mock<ConnectedDeviceRepository>();
        updater = mock<DeviceUpdaterInterface>();
        logger = mock<Logger>();
        repository.getById.mockReturnValue(createTestDevice());
        updater.update.mockResolvedValue(result);
        handler = new DeviceUpdateHandler(repository, updater, logger);
    });

    it('acks the update result', async () => {
        const ack = vi.fn();

        await handler.handle({ deviceId, data: { foo: 1 } }, ack);

        expect(ack).toHaveBeenCalledExactlyOnceWith(result);
    });

    it('applies the update also if the ack sent by the client is not a function', async () => {
        await handler.handle({ deviceId, data: { foo: 1 } }, 'ack');

        expect(updater.update).toHaveBeenCalledTimes(1);
    });

    it('applies the update also without an ack callback', async () => {
        await handler.handle({ deviceId, data: { foo: 1 } });

        expect(updater.update).toHaveBeenCalledTimes(1);
    });

    it('acks an error for an unknown device', async () => {
        repository.getById.mockReturnValue(null);
        const ack = vi.fn();

        await handler.handle({ deviceId, data: { foo: 1 } }, ack);

        expect(ack).toHaveBeenCalledExactlyOnceWith({ error: `Device ${deviceId} not found` });
    });

    it('acks an error if the update is not an object', async () => {
        const ack = vi.fn();

        await handler.handle({ deviceId, data: [1, 2] }, ack);

        expect(ack).toHaveBeenCalledExactlyOnceWith({ error: 'The update must be an object of attribute values' });
        expect(updater.update).not.toHaveBeenCalled();
    });

    it.each([
        ['null', null],
        ['text', 'update'],
        ['without deviceId', { data: { foo: 1 } }],
        ['with a deviceId that is not a string', { deviceId: 1, data: { foo: 1 } }],
        ['without data', { deviceId }],
    ])('acks an error for a message %s', async (_, message) => {
        const ack = vi.fn();

        await handler.handle(message, ack);

        expect(ack).toHaveBeenCalledExactlyOnceWith({ error: 'The message must contain a deviceId and data' });
        expect(updater.update).not.toHaveBeenCalled();
    });

    it('acks an error without logging it when the device is closing', async () => {
        updater.update.mockRejectedValue(new DeviceClosedError('Cannot update device as it is closed or closing'));
        const ack = vi.fn();

        await handler.handle({ deviceId, data: { foo: 1 } }, ack);

        expect(ack).toHaveBeenCalledExactlyOnceWith({ error: 'Cannot update device as it is closed or closing' });
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('acks and logs an unexpected error', async () => {
        updater.update.mockRejectedValue(new Error('boom'));
        const ack = vi.fn();

        await handler.handle({ deviceId, data: { foo: 1 } }, ack);

        expect(ack).toHaveBeenCalledExactlyOnceWith({ error: 'boom' });
        expect(logger.error).toHaveBeenCalledOnce();
    });
});
