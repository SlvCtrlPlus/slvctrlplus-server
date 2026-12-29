import { EventEmitter } from 'events';
import { mock } from 'vitest-mock-extended';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import Device from '../../../../../src/device/device.js';
import type { AnyDeviceLogic } from '../../../../../src/device/logic/deviceLogic.js';
import type Logger from '../../../../../src/logging/Logger.js';
import AttributesValidator from '../../../../../src/device/attribute/attributesValidator.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

export function createLogger(): Logger {
    const logger = mock<Logger>();
    logger.child.mockReturnValue(logger);

    return logger;
}

/** Creates the device hosting the logic, with a real validator. */
export function createVirtualDevice(logic: AnyDeviceLogic, logger = createLogger()): Device {
    return new Device(
        { deviceId: DeviceId.create('device-id'), deviceName: 'device name', provider: 'virtual', connectedSince: new Date() },
        logic,
        new AttributesValidator(createValidatorFactory(), logger),
        new EventEmitter(),
        logger,
    );
}
