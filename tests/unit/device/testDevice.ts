import { EventEmitter } from "events";
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import Device from "../../../src/device/device.js";
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import AttributesValidator from '../../../src/device/attribute/attributesValidator.js';
import { createValidatorFactory } from '../schemaValidation/createValidatorFactory.js';
import TestDeviceLogic from './testDeviceLogic.js';

export default class TestDevice extends Device
{
    public constructor(
        deviceId: DeviceId,
        deviceName: string,
        connectedSince: Date,
        eventEmitter: EventEmitter,
    ) {
        const logger = mock<Logger>();
        logger.child.mockReturnValue(mock<Logger>());

        super(
            { deviceId, deviceName, provider: 'dummy', connectedSince },
            new TestDeviceLogic(Type.Object({}), {}),
            new AttributesValidator(createValidatorFactory(), logger),
            eventEmitter,
            logger,
        );
    }
}

export const createTestDevice = (): TestDevice => {
    return new TestDevice(DeviceId.create('foo'), 'Foo', new Date(), new EventEmitter());
}
