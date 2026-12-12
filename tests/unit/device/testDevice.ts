import { EventEmitter } from "events";
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import Device from "../../../src/device/device.js";
import type { UpdateHandlers } from "../../../src/device/device.js";
import { DeviceId } from '../../../src/device/deviceId.js';
import Logger from '../../../src/logging/Logger.js';
import type { TObject } from '@sinclair/typebox';
import { createValidatorFactory } from '../schemaValidation/createValidatorFactory.js';

export default class TestDevice extends Device
{
    public constructor(
        deviceId: DeviceId,
        deviceName: string,
        connectedSince: Date,
        controllable: boolean,
        eventEmitter: EventEmitter,
    ) {
        const logger = mock<Logger>();
        logger.child.mockReturnValue(mock<Logger>());

        super(
            { deviceId, deviceName, provider: 'dummy', connectedSince, controllable },
            Type.Object({}),
            {},
            createValidatorFactory(),
            {},
            eventEmitter,
            logger,
        );
    }

    protected override updateHandlers(): UpdateHandlers<TObject> {
        return {};
    }
}

export const createTestDevice = (): TestDevice => {
    return new TestDevice(DeviceId.create('foo'), 'Foo', new Date(), false, new EventEmitter());
}
