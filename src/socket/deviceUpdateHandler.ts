import type ConnectedDeviceRepository from '../repository/connectedDeviceRepository.js';
import type DeviceUpdaterInterface from '../device/updater/deviceUpdaterInterface.js';
import type { DeviceUpdateAck, DeviceUpdateData } from './types.js';
import type Logger from '../logging/Logger.js';
import { logError } from '../util/error.js';
import { normalizeError } from '../util/typeUtils.js';
import { isAnyDeviceUpdate } from '../device/device.js';
import DeviceClosedError from '../device/deviceClosedError.js';

export default class DeviceUpdateHandler
{
    private readonly connectedDeviceRepository: ConnectedDeviceRepository;

    private readonly deviceUpdater: DeviceUpdaterInterface;

    private readonly logger: Logger;

    public constructor(
        connectedDeviceRepository: ConnectedDeviceRepository,
        deviceUpdater: DeviceUpdaterInterface,
        logger: Logger,
    ) {
        this.connectedDeviceRepository = connectedDeviceRepository;
        this.deviceUpdater = deviceUpdater;
        this.logger = logger;
    }

    /** `message` and `ack` are untyped, as they come from the client as they are. */
    public async handle(message: unknown, clientAck?: unknown): Promise<void> {
        const ack = DeviceUpdateHandler.isAck(clientAck) ? clientAck : undefined;

        if (!DeviceUpdateHandler.isDeviceUpdateData(message)) {
            ack?.({ error: 'The message must contain a deviceId and data' });
            return;
        }

        const deviceId = message.deviceId;
        const device = this.connectedDeviceRepository.getById(deviceId);

        if (null === device) {
            ack?.({ error: `Device ${deviceId} not found` });
            return;
        }

        const update: unknown = message.data;

        if (!isAnyDeviceUpdate(update)) {
            ack?.({ error: 'The update must be an object of attribute values' });
            return;
        }

        let response: DeviceUpdateAck;

        try {
            response = await this.deviceUpdater.update(device, update);
        } catch (err: unknown) {
            // expected while the device disconnects
            if (!(err instanceof DeviceClosedError)) {
                logError(this.logger, `Error while updating device with id ${deviceId}`, err);
            }

            response = { error: normalizeError(err).message };
        }

        ack?.(response);
    }

    private static isAck(ack: unknown): ack is (response: DeviceUpdateAck) => void {
        return typeof ack === 'function';
    }

    private static isDeviceUpdateData(message: unknown): message is DeviceUpdateData {
        return typeof message === 'object' && message !== null
            && 'deviceId' in message && typeof message.deviceId === 'string'
            && 'data' in message;
    }
}
