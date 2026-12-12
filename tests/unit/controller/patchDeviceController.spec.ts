import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import PatchDeviceController from '../../../src/controller/patchDeviceController.js';
import type ConnectedDeviceRepository from '../../../src/repository/connectedDeviceRepository.js';
import type DeviceUpdaterInterface from '../../../src/device/updater/deviceUpdaterInterface.js';
import { DeviceId } from '../../../src/device/deviceId.js';
import DeviceClosedError from '../../../src/device/deviceClosedError.js';
import { createTestDevice } from '../device/testDevice.js';

describe('PatchDeviceController', () => {
    let repository: MockProxy<ConnectedDeviceRepository>;
    let updater: MockProxy<DeviceUpdaterInterface>;
    let response: MockProxy<Response>;

    function execute(body: unknown): Promise<void> {
        const request = mock<Request<{ deviceId: DeviceId }, unknown, unknown>>();
        request.params = { deviceId: DeviceId.create('device-id') };
        request.body = body;

        return new PatchDeviceController(repository, updater).execute(request, response);
    }

    beforeEach(() => {
        repository = mock<ConnectedDeviceRepository>();
        updater = mock<DeviceUpdaterInterface>();
        response = mock<Response>();
        response.status.mockReturnValue(response);
        repository.getById.mockReturnValue(createTestDevice());
    });

    it('responds 200 with the update result, also when it has errors', async () => {
        const result = { deviceData: {}, applied: [], errors: [{ path: '/foo', reason: 'invalid' as const, message: 'is not an attribute of the device' }] };
        updater.update.mockResolvedValue(result);

        await execute({ foo: 1 });

        expect(response.status).toHaveBeenCalledWith(200);
        expect(response.json).toHaveBeenCalledWith(result);
    });

    it('responds 404 for an unknown device', async () => {
        repository.getById.mockReturnValue(null);

        await execute({ foo: 1 });

        expect(response.sendStatus).toHaveBeenCalledWith(404);
        expect(updater.update).not.toHaveBeenCalled();
    });

    it.each([[null], [[1, 2]], ['text']])('responds 400 if the body %j is not an object', async (body) => {
        await execute(body);

        expect(response.status).toHaveBeenCalledWith(400);
        expect(updater.update).not.toHaveBeenCalled();
    });

    it('responds 409 if the device is closing or closed', async () => {
        updater.update.mockRejectedValue(new DeviceClosedError('Cannot update device as it is closed or closing'));

        await execute({ foo: 1 });

        expect(response.status).toHaveBeenCalledWith(409);
        expect(response.send).toHaveBeenCalledWith('Cannot update device as it is closed or closing');
    });

    it('responds 500 for other errors', async () => {
        updater.update.mockRejectedValue(new Error('boom'));

        await execute({ foo: 1 });

        expect(response.status).toHaveBeenCalledWith(500);
    });
});
