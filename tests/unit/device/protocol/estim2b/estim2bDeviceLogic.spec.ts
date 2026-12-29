import { assert, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import EStim2bDeviceLogic from '../../../../../src/device/protocol/estim2b/estim2bDeviceLogic.js';
import ProtocolClient from '../../../../../src/device/protocol/protocolClient.js';
import Device from '../../../../../src/device/device.js';
import EStim2bProtocol, { EStim2bMode, EStim2bStatus } from '../../../../../src/device/protocol/estim2b/estim2bProtocol.js';
import DeviceBidirectionalTransport from '../../../../../src/device/transport/deviceBidirectionalTransport.js';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import Logger from '../../../../../src/logging/Logger.js';
import EventEmitter from 'events';
import type JsonSchemaValidatorFactory from '../../../../../src/schemaValidation/JsonSchemaValidatorFactory.js';
import AttributesValidator from '../../../../../src/device/attribute/attributesValidator.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

describe('EStim2bDeviceLogic', () => {

    function createStatus(overrides: Partial<EStim2bStatus> = {}): EStim2bStatus {
        return {
            batteryLevel: 600,
            channelALevel: 20,
            channelBLevel: 10,
            pulseFrequency: 50,
            pulsePwm: 50,
            currentMode: EStim2bMode.pulse,
            powerMode: 'L',
            channelsJoined: false,
            firmwareVersion: '1.0.0',
            ...overrides,
        };
    }

    /** Creates the logic with `status` as the first status and the device hosting it; the calls made for that are cleared. */
    async function createDevice(
        status: EStim2bStatus,
        protocol: MockProxy<EStim2bProtocol>,
        transport: MockProxy<DeviceBidirectionalTransport>,
        validatorFactory: JsonSchemaValidatorFactory = createValidatorFactory(),
    ): Promise<Device> {
        protocol.isResponseMatchingMessage.mockReturnValue(true);
        protocol.encode.mockReturnValueOnce(Buffer.from(''));
        transport.sendAndAwaitReceive.mockResolvedValueOnce(Buffer.from('status'));
        protocol.decode.mockReturnValueOnce({ message: status });

        const logic = await EStim2bDeviceLogic.create(protocol, new ProtocolClient(protocol, transport));

        for (const fn of [protocol.createGetStatusCommand, protocol.encode, protocol.decode, transport.sendAndAwaitReceive]) {
            fn.mockClear();
        }

        const logger = mock<Logger>();
        logger.child.mockReturnValue(logger);

        return new Device(
            {
                deviceId: DeviceId.create('device-id'),
                deviceName: 'ET-312',
                provider: 'estim2b',
                connectedSince: new Date(),
            },
            logic,
            new AttributesValidator(validatorFactory, logger),
            new EventEmitter(),
            logger,
        );
    }

    describe('humanReadableBatteryLevel', () => {

        it.each([
            { adc: 721, expected: 'mains' },
            { adc: 600, expected: 'full' },
            { adc: 535, expected: 'medium' },
            { adc: 510, expected: 'low' },
            { adc: 500, expected: 'critical' },
        ])('returns $expected for ADC value $adc', ({ adc, expected }) => {
            expect(EStim2bDeviceLogic.humanReadableBatteryLevel(adc)).toStrictEqual(expected);
        });
    });

    it('sets mode and updates attributes', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus({ currentMode: EStim2bMode.pulse });
        const responseStatus = createStatus({ currentMode: EStim2bMode.bounce });
        const encodedCommand = Buffer.from('M1');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetModeCommand.mockReturnValue(`M${EStim2bMode.bounce}`);
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ mode: EStim2bMode.bounce });

        expect(mockProtocol.createSetModeCommand).toHaveBeenCalledWith(EStim2bMode.bounce);
        expect(mockProtocol.encode).toHaveBeenCalledWith(`M${EStim2bMode.bounce}`);
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        expect(mockProtocol.decode).toHaveBeenCalledWith(responseBuffer);
        expect(device.getDeviceData().mode).toStrictEqual(EStim2bMode.bounce);
    });

    it('sets channel A level and updates attributes', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus();
        const responseStatus = createStatus({ channelALevel: 50 });
        const encodedCommand = Buffer.from('A50');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetPowerCommand.mockReturnValue('A50');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ channelALevel: 50 });

        expect(mockProtocol.createSetPowerCommand).toHaveBeenCalledWith('A', 50);
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        expect(device.getDeviceData().channelALevel).toStrictEqual(50);
    });

    it('sets channel B level and updates attributes', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus();
        const responseStatus = createStatus({ channelBLevel: 30 });
        const encodedCommand = Buffer.from('B30');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetPowerCommand.mockReturnValue('B30');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ channelBLevel: 30 });

        expect(mockProtocol.createSetPowerCommand).toHaveBeenCalledWith('B', 30);
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        expect(device.getDeviceData().channelBLevel).toStrictEqual(30);
    });

    it('sets pulse frequency and updates attributes', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus({ currentMode: EStim2bMode.pulse });
        const responseStatus = createStatus({ currentMode: EStim2bMode.pulse, pulseFrequency: 75 });
        const encodedCommand = Buffer.from('C75');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetPulseFrequencyCommand.mockReturnValue('C75');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ pulseFrequency: 75 });

        expect(mockProtocol.createSetPulseFrequencyCommand).toHaveBeenCalledWith(75);
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        expect(device.getDeviceData().pulseFrequency).toStrictEqual(75);
    });

    it('sets pulse PWM and updates attributes', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus({ currentMode: EStim2bMode.pulse });
        const responseStatus = createStatus({ currentMode: EStim2bMode.pulse, pulsePwm: 25 });
        const encodedCommand = Buffer.from('D25');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetPulsePwmCommand.mockReturnValue('D25');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ pulsePwm: 25 });

        expect(mockProtocol.createSetPulsePwmCommand).toHaveBeenCalledWith(25);
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        const data = device.getDeviceData();
        assert('pulsePwm' in data);
        expect(data.pulsePwm).toStrictEqual(25);
    });

    it('sets high power mode to high', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus({ powerMode: 'L' });
        const responseStatus = createStatus({ powerMode: 'H' });
        const encodedCommand = Buffer.from('H');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetPowerModeCommand.mockReturnValue('H');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ highPowerMode: true });

        expect(mockProtocol.createSetPowerModeCommand).toHaveBeenCalledWith('H');
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        expect(device.getDeviceData().highPowerMode).toStrictEqual(true);
    });

    it('sets high power mode to low', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus({ powerMode: 'H' });
        const responseStatus = createStatus({ powerMode: 'L' });
        const encodedCommand = Buffer.from('L');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createSetPowerModeCommand.mockReturnValue('L');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: responseStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.updateDeviceData({ highPowerMode: false });

        expect(mockProtocol.createSetPowerModeCommand).toHaveBeenCalledWith('L');
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);
        expect(device.getDeviceData().highPowerMode).toStrictEqual(false);
    });

    it('propagates transport errors', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const errorMessage = 'Connection lost';

        mockProtocol.createSetPowerCommand.mockReturnValue('A50');
        mockProtocol.encode.mockReturnValue(Buffer.from('A50'));
        mockTransport.sendAndAwaitReceive.mockRejectedValue(new Error(errorMessage));

        const device = await createDevice(createStatus(), mockProtocol, mockTransport);

        const result = await device.updateDeviceData({ channelALevel: 50 });

        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]?.message).toBe(errorMessage);
    });

    it('collects error when protocol decode returns an error', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const responseBuffer = Buffer.from('bad response');

        mockProtocol.createSetPowerCommand.mockReturnValue('A50');
        mockProtocol.encode.mockReturnValue(Buffer.from('A50'));
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ error: { type: 'invalid_frame', reason: 'unexpected byte' } });

        const device = await createDevice(createStatus(), mockProtocol, mockTransport);

        const result = await device.updateDeviceData({ channelALevel: 50 });

        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]?.message).toContain('unexpected byte');
    });

    it('updates attribute values on refresh', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        const initialStatus = createStatus();
        const refreshedStatus = createStatus({
            channelALevel: 75,
            channelBLevel: 40,
            pulseFrequency: 80,
            pulsePwm: 30,
            powerMode: 'H',
            channelsJoined: true,
            batteryLevel: 510,
        });
        const encodedCommand = Buffer.from('');
        const responseBuffer = Buffer.from('response');

        mockProtocol.createGetStatusCommand.mockReturnValue('');
        mockProtocol.encode.mockReturnValue(encodedCommand);
        mockTransport.sendAndAwaitReceive.mockResolvedValue(responseBuffer);
        mockProtocol.decode.mockReturnValue({ message: refreshedStatus });

        const device = await createDevice(initialStatus, mockProtocol, mockTransport);

        await device.refresh();

        expect(mockProtocol.createGetStatusCommand).toHaveBeenCalled();
        expect(mockTransport.sendAndAwaitReceive).toHaveBeenCalledWith(encodedCommand, 250);

        const data = device.getDeviceData();
        assert('pulsePwm' in data);
        expect(data.channelALevel).toStrictEqual(75);
        expect(data.channelBLevel).toStrictEqual(40);
        expect(data.pulseFrequency).toStrictEqual(80);
        expect(data.pulsePwm).toStrictEqual(30);
        expect(data.highPowerMode).toStrictEqual(true);
        expect(data.channelsJoined).toStrictEqual(true);
        expect(data.batteryStatus).toStrictEqual('low');
    });

    describe('schema rebuild on status updates', () => {
        function mockRefreshResponse(protocol: MockProxy<EStim2bProtocol>, transport: MockProxy<DeviceBidirectionalTransport>, status: EStim2bStatus): void {
            protocol.createGetStatusCommand.mockReturnValue('');
            protocol.encode.mockReturnValue(Buffer.from(''));
            transport.sendAndAwaitReceive.mockResolvedValue(Buffer.from('response'));
            protocol.decode.mockReturnValue({ message: status });
        }

        it('rebuilds the schema and drops attributes of the previous mode when the reported mode changes', async () => {
            const mockProtocol = mock<EStim2bProtocol>();
            const mockTransport = mock<DeviceBidirectionalTransport>();
            const validatorFactory = createValidatorFactory();
            const create = vi.spyOn(validatorFactory, 'create');
            mockRefreshResponse(mockProtocol, mockTransport, createStatus({ currentMode: EStim2bMode.continuous }));

            const device = await createDevice(createStatus({ currentMode: EStim2bMode.pulse }), mockProtocol, mockTransport, validatorFactory);
            await device.refresh();

            expect(create).toHaveBeenCalledTimes(2);
            expect(create.mock.lastCall?.[0]).toHaveProperty(['properties', 'pulseFrequency']);
            expect(create.mock.lastCall?.[0]).not.toHaveProperty(['properties', 'pulsePwm']);
            expect(device.getDeviceData()).not.toHaveProperty('pulsePwm');
            expect(device.getDeviceData().mode).toStrictEqual(EStim2bMode.continuous);
        });

        it('keeps the schema when the reported mode is unchanged', async () => {
            const mockProtocol = mock<EStim2bProtocol>();
            const mockTransport = mock<DeviceBidirectionalTransport>();
            const validatorFactory = createValidatorFactory();
            const create = vi.spyOn(validatorFactory, 'create');
            mockRefreshResponse(mockProtocol, mockTransport, createStatus({ currentMode: EStim2bMode.pulse, channelALevel: 42 }));

            const device = await createDevice(createStatus({ currentMode: EStim2bMode.pulse }), mockProtocol, mockTransport, validatorFactory);
            await device.refresh();

            expect(create).toHaveBeenCalledTimes(1);
            expect(device.getDeviceData().channelALevel).toStrictEqual(42);
        });
    });

    describe('mode and pulse PWM in one update', () => {
        function mockStatusResponses(protocol: MockProxy<EStim2bProtocol>, transport: MockProxy<DeviceBidirectionalTransport>, ...statuses: EStim2bStatus[]): void {
            protocol.createSetModeCommand.mockImplementation(mode => `M${mode}`);
            protocol.createSetPulsePwmCommand.mockImplementation(pwm => `D${pwm}`);
            protocol.encode.mockImplementation(command => Buffer.from(command));
            transport.sendAndAwaitReceive.mockResolvedValue(Buffer.from('response'));
            for (const status of statuses) {
                protocol.decode.mockReturnValueOnce({ message: status });
            }
        }

        it('applies pulse PWM sent together with a mode that has it', async () => {
            const mockProtocol = mock<EStim2bProtocol>();
            const mockTransport = mock<DeviceBidirectionalTransport>();
            const device = await createDevice(createStatus({ currentMode: EStim2bMode.continuous }), mockProtocol, mockTransport, createValidatorFactory());
            mockStatusResponses(
                mockProtocol,
                mockTransport,
                createStatus({ currentMode: EStim2bMode.pulse, pulsePwm: 50 }),
                createStatus({ currentMode: EStim2bMode.pulse, pulsePwm: 70 }),
            );

            const result = await device.updateDeviceData({ mode: EStim2bMode.pulse, pulsePwm: 70 });

            expect(result.applied).toStrictEqual(['/mode', '/pulsePwm']);
            expect(result.errors).toStrictEqual([]);
            expect(result.values).toHaveProperty('pulsePwm', 70);
        });

        it('rejects pulse PWM sent together with a mode that does not have it', async () => {
            const mockProtocol = mock<EStim2bProtocol>();
            const mockTransport = mock<DeviceBidirectionalTransport>();
            const device = await createDevice(createStatus({ currentMode: EStim2bMode.pulse }), mockProtocol, mockTransport, createValidatorFactory());
            mockStatusResponses(mockProtocol, mockTransport, createStatus({ currentMode: EStim2bMode.continuous }));

            const result = await device.updateDeviceData({ mode: EStim2bMode.continuous, pulsePwm: 70 });

            expect(result.applied).toStrictEqual(['/mode']);
            expect(result.errors).toStrictEqual([{ path: '/pulsePwm', reason: 'invalid', message: 'is not an attribute of the device' }]);
            expect(result.values).not.toHaveProperty('pulsePwm');
            expect(mockProtocol.createSetPulsePwmCommand).not.toHaveBeenCalled();
        });
    });

    it('sends the levels last, after the power mode (which resets them) and the pulse settings', async () => {
        const mockProtocol = mock<EStim2bProtocol>();
        const mockTransport = mock<DeviceBidirectionalTransport>();
        mockProtocol.createSetModeCommand.mockImplementation(mode => `M${mode}`);
        mockProtocol.createSetPowerModeCommand.mockImplementation(powerMode => powerMode);
        mockProtocol.createSetPulseFrequencyCommand.mockImplementation(frequency => `C${frequency}`);
        mockProtocol.createSetPulsePwmCommand.mockImplementation(pwm => `D${pwm}`);
        mockProtocol.createSetPowerCommand.mockImplementation((channel, level) => `${channel}${level}`);
        mockProtocol.encode.mockImplementation(command => Buffer.from(command));
        mockTransport.sendAndAwaitReceive.mockResolvedValue(Buffer.from('response'));
        mockProtocol.decode.mockReturnValue({ message: createStatus() });

        const device = await createDevice(createStatus(), mockProtocol, mockTransport);
        await device.updateDeviceData({ channelBLevel: 30, channelALevel: 40, pulsePwm: 60, pulseFrequency: 70, highPowerMode: true, mode: EStim2bMode.pulse });

        expect(mockProtocol.encode.mock.calls.map(([command]) => command)).toStrictEqual(['M0', 'H', 'C70', 'D60', 'A40', 'B30']);
    });
});
