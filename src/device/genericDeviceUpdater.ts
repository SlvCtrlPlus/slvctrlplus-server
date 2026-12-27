import type Device from './device.js';
import type { AnyDeviceUpdate, DeviceUpdateResult } from './device.js';
import type DeviceUpdaterInterface from './updater/deviceUpdaterInterface.js';
import type Logger from '../logging/Logger.js';
import { logError } from '../util/error.js';
import DeviceClosedError from './deviceClosedError.js';
import DeviceState from './deviceState.js';

export default class GenericDeviceUpdater implements DeviceUpdaterInterface
{
    private readonly logger: Logger;

    private readonly failedMessageCountPerDevice = new Map<string, number>();

    public constructor(logger: Logger) {
        this.logger = logger.child({ name: GenericDeviceUpdater.name });
    }

    public async update(device: Device, data: AnyDeviceUpdate): Promise<DeviceUpdateResult> {
        const deviceLogMsg = `device: ${device.getDeviceId} -> ${JSON.stringify(data)}`;

        try {
            const result = await device.updateDeviceData(data);

            if (result.errors.length > 0) {
                this.logger.warn(`${deviceLogMsg} -> completed with ${result.errors.length} error(s)`);
                for (const error of result.errors) {
                    this.logger.warn(`  ${error.path}: ${error.message}`);
                }
            } else {
                this.logger.info(`${deviceLogMsg} -> done`);
            }

            // attributes not sent because the device started closing are no failure either
            const closing = device.getState === DeviceState.closing || device.getState === DeviceState.closed;

            if (!closing && result.errors.some(error => error.reason === 'failed')) {
                this.countFailedUpdate(device);
            } else {
                this.failedMessageCountPerDevice.delete(device.getDeviceId);
            }

            return result;
        } catch (e: unknown) {
            // expected while the device disconnects, so not a failure
            if (!(e instanceof DeviceClosedError)) {
                logError(this.logger, `${deviceLogMsg} -> failed`, e);
                this.countFailedUpdate(device);
            }

            throw e;
        }
    }

    private countFailedUpdate(device: Device): void {
        const failedMessageCount = (this.failedMessageCountPerDevice.get(device.getDeviceId) ?? 0) + 1;
        this.failedMessageCountPerDevice.set(device.getDeviceId, failedMessageCount);

        if (failedMessageCount % 10 === 0) {
            this.logger.warn(`Device ${device.getDeviceId} has ${failedMessageCount} failed update attempts`);
        }
    }
}
