import type { Request, Response } from 'express';
import BaseError from 'modern-errors';
import type ControllerInterface from './controllerInterface.js';
import type ConnectedDeviceRepository from '../repository/connectedDeviceRepository.js';
import type DeviceUpdaterInterface from '../device/updater/deviceUpdaterInterface.js';
import { isAnyDeviceUpdate } from '../device/device.js';
import type { DeviceId } from '../device/deviceId.js';
import { StatusCodes } from 'http-status-codes';
import DeviceClosedError from '../device/deviceClosedError.js';

type PatchDeviceRequest = Request<{ deviceId: DeviceId }, unknown, unknown>;

export default class PatchDeviceController implements ControllerInterface
{
    private readonly connectedDeviceRepository: ConnectedDeviceRepository;

    private readonly deviceUpdater: DeviceUpdaterInterface;

    public constructor(connectedDeviceRepository: ConnectedDeviceRepository, deviceUpdater: DeviceUpdaterInterface)
    {
        this.connectedDeviceRepository = connectedDeviceRepository;
        this.deviceUpdater = deviceUpdater;
    }

    public async execute(req: PatchDeviceRequest, res: Response): Promise<void>
    {
        const { deviceId } = req.params;
        const device = this.connectedDeviceRepository.getById(deviceId);

        if (null === device) {
            res.sendStatus(StatusCodes.NOT_FOUND);
            return;
        }

        if (!isAnyDeviceUpdate(req.body)) {
            res.status(StatusCodes.BAD_REQUEST).send('The update must be an object of attribute values');
            return;
        }

        try {
            const result = await this.deviceUpdater.update(device, req.body);
            res.status(StatusCodes.OK).json(result);
        } catch (e: unknown) {
            if (e instanceof DeviceClosedError) {
                res.status(StatusCodes.CONFLICT).send(e.message);
                return;
            }

            const error = BaseError.normalize(e);
            res.status(StatusCodes.INTERNAL_SERVER_ERROR).send(error.message);
        }
    }
}
