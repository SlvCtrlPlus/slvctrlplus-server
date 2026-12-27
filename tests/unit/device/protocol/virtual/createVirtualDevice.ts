import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import Device from '../../../../../src/device/device.js';
import type { AnyDeviceLogic } from '../../../../../src/device/logic/deviceLogic.js';
import type Logger from '../../../../../src/logging/Logger.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

export function createLogger(): Logger {
    const logger = mock<Logger>();
    logger.child.mockReturnValue(logger);

    return logger;
}

/** Probes the logic and creates the device hosting it, with a real validator. */
export async function createVirtualDevice(logic: AnyDeviceLogic, logger = createLogger()): Promise<Device> {
    await logic.probe();

    return new Device(
        { deviceId: DeviceId.create('device-id'), deviceName: 'device name', provider: 'virtual', connectedSince: new Date() },
        logic,
        createValidatorFactory(),
        new EventEmitter(),
        logger,
    );
}
