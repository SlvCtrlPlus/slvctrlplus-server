import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import Estim2bDeviceFactory from '../../../../../src/device/protocol/estim2b/estim2bDeviceFactory.js';
import type KnownDeviceRegistry from '../../../../../src/device/knownDeviceRegistry.js';
import KnownDevice from '../../../../../src/settings/knownDevice.js';
import DateFactory from '../../../../../src/factory/dateFactory.js';
import EventEmitterFactory from '../../../../../src/factory/eventEmitterFactory.js';
import type Logger from '../../../../../src/logging/Logger.js';
import type EStim2bProtocol from '../../../../../src/device/protocol/estim2b/estim2bProtocol.js';
import { EStim2bMode } from '../../../../../src/device/protocol/estim2b/estim2bProtocol.js';
import type DeviceBidirectionalTransport from '../../../../../src/device/transport/deviceBidirectionalTransport.js';
import { DetectionId } from '../../../../../src/device/deviceId.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

describe('Estim2bDeviceFactory', () => {
    it('does not persist the device, as it has no serial number', () => {
        const knownDeviceRegistry = mock<KnownDeviceRegistry>();
        knownDeviceRegistry.resolve.mockImplementation((deviceId, type, provider) => new KnownDevice(deviceId, 'E-Stim 2B', type, provider));
        const logger = mock<Logger>();
        logger.child.mockReturnValue(mock<Logger>());
        const factory = new Estim2bDeviceFactory(new DateFactory(), new EventEmitterFactory(), knownDeviceRegistry, createValidatorFactory(), logger);

        factory.create(
            DetectionId.create('serial-port'),
            mock<EStim2bProtocol>(),
            mock<DeviceBidirectionalTransport>(),
            {
                batteryLevel: 600,
                channelALevel: 0,
                channelBLevel: 0,
                pulseFrequency: 50,
                pulsePwm: 50,
                currentMode: EStim2bMode.pulse,
                powerMode: 'L',
                channelsJoined: false,
                firmwareVersion: '1.0.0',
            },
            'serial',
        );

        expect(knownDeviceRegistry.resolve).toHaveBeenCalledOnce();
        expect(knownDeviceRegistry.persist).not.toHaveBeenCalled();
    });
});
