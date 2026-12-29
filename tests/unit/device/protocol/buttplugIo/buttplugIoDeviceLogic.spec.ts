import { ActuatorType, ButtplugClientDevice, GenericDeviceMessageAttributes, MessageAttributes, SensorDeviceMessageAttributes, SensorType } from 'buttplug';
import ButtplugIoDeviceLogic from '../../../../../src/device/protocol/buttplugIo/buttplugIoDeviceLogic.js';
import { describe, it, expect, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import { EventEmitter } from 'events';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import DeviceState from '../../../../../src/device/deviceState.js';
import Device from '../../../../../src/device/device.js';
import Logger from '../../../../../src/logging/Logger.js';
import AttributesValidator from '../../../../../src/device/attribute/attributesValidator.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

describe('ButtplugIoDeviceLogic', () => {

    function actuator(type: ActuatorType, index: number, stepCount: number): GenericDeviceMessageAttributes {
        return new GenericDeviceMessageAttributes({ ActuatorType: type, Index: index, StepCount: stepCount, FeatureDescriptor: type });
    }

    function sensor(type: SensorType, index: number, range?: number[]): SensorDeviceMessageAttributes {
        const attributes = new SensorDeviceMessageAttributes({ Index: index, FeatureDescriptor: type });
        attributes.SensorType = type;

        return Object.assign(attributes, range === undefined ? {} : { SensorRange: range });
    }

    function createButtplugDevice(messageAttributes: Partial<MessageAttributes>): MockProxy<ButtplugClientDevice> {
        const buttplugDevice = mock<ButtplugClientDevice>();
        Object.defineProperty(buttplugDevice, 'name', { get: () => 'device model', configurable: true });
        Object.defineProperty(buttplugDevice, 'messageAttributes', { get: () => new MessageAttributes(messageAttributes), configurable: true });

        return buttplugDevice;
    }

    function createDevice(buttplugDevice: ButtplugClientDevice): Device {
        const logger = mock<Logger>();
        logger.child.mockReturnValue(logger);

        return new Device(
            { deviceId: DeviceId.create('device-id'), deviceName: 'device name', provider: 'deviceProvider', connectedSince: new Date() },
            new ButtplugIoDeviceLogic(buttplugDevice, new EventEmitter(), logger),
            new AttributesValidator(createValidatorFactory(), logger),
            new EventEmitter(),
            logger,
        );
    }

    it('describes the actuators and sensors of the device', () => {
        const logic = new ButtplugIoDeviceLogic(createButtplugDevice({
            ScalarCmd: [actuator(ActuatorType.Vibrate, 0, 20), actuator(ActuatorType.Rotate, 1, 2)],
            SensorReadCmd: [sensor(SensorType.Battery, 0, [0, 100]), sensor(SensorType.Pressure, 1)],
        }), new EventEmitter(), mock<Logger>());

        const { schema, values } = logic.getAttributes();

        expect(logic.info).toStrictEqual({ deviceModel: 'device model' });
        expect(values).toStrictEqual({ 'Vibrate-0': 0, 'Rotate-1': false, 'Battery-0': 0, 'Pressure-1': 0 });
        expect(schema.properties).toMatchObject({
            'Vibrate-0': { type: 'integer', minimum: 0, maximum: 20 },
            'Rotate-1': { type: 'boolean' },
            'Battery-0': { type: 'integer', minimum: 0, maximum: 100, readOnly: true },
            'Pressure-1': { type: 'integer', readOnly: true },
        });
    });

    it.each([
        { value: true, scalar: 1 },
        { value: false, scalar: 0 },
    ])('updates device data and calls buttplugClientDevice on setting boolean attribute to $value', async ({ value, scalar }) => {
        const buttplugDevice = createButtplugDevice({ ScalarCmd: [actuator(ActuatorType.Rotate, 1, 2)] });
        const device = createDevice(buttplugDevice);

        await device.updateDeviceData({ 'Rotate-1': value });

        expect(device.getDeviceData()['Rotate-1']).toStrictEqual(value);
        expect(buttplugDevice.scalar).toHaveBeenCalledExactlyOnceWith({ ActuatorType: 'Rotate', Index: 1, Scalar: scalar });
    });

    it('updates device data and calls buttplugClientDevice on setting range attribute', async () => {
        const buttplugDevice = createButtplugDevice({ ScalarCmd: [actuator(ActuatorType.Vibrate, 2, 20)] });
        const device = createDevice(buttplugDevice);

        await device.updateDeviceData({ 'Vibrate-2': 5 });

        expect(device.getDeviceData()['Vibrate-2']).toStrictEqual(5);
        expect(buttplugDevice.scalar).toHaveBeenCalledExactlyOnceWith({ ActuatorType: 'Vibrate', Index: 2, Scalar: 5 / 20 });
    });

    it('keeps the previous value when the command fails', async () => {
        const buttplugDevice = createButtplugDevice({ ScalarCmd: [actuator(ActuatorType.Vibrate, 0, 20)] });
        buttplugDevice.scalar.mockRejectedValue(new Error('not connected'));
        const device = createDevice(buttplugDevice);

        const result = await device.updateDeviceData({ 'Vibrate-0': 5 });

        expect(result.errors).toStrictEqual([{ path: '/Vibrate-0', reason: 'failed', message: 'not connected' }]);
        expect(device.getDeviceData()['Vibrate-0']).toBe(0);
    });

    it('reports writes to read-only sensor attributes without calling buttplugClientDevice', async () => {
        const buttplugDevice = createButtplugDevice({ SensorReadCmd: [sensor(SensorType.Pressure, 1)] });
        const device = createDevice(buttplugDevice);

        const result = await device.updateDeviceData({ 'Pressure-1': 10 });

        expect(result.errors).toStrictEqual([{ path: '/Pressure-1', reason: 'invalid', message: 'must not be written (read-only)' }]);
        expect(device.getDeviceData()['Pressure-1']).toStrictEqual(0);
        expect(buttplugDevice.scalar).not.toHaveBeenCalled();
    });

    it('updates sensor attribute values on refresh, ignoring invalid ones', async () => {
        const buttplugDevice = createButtplugDevice({ SensorReadCmd: [sensor(SensorType.Battery, 0, [0, 100])] });
        const device = createDevice(buttplugDevice);

        buttplugDevice.sensorRead.mockResolvedValue([85]);
        await device.refresh();

        expect(buttplugDevice.sensorRead).toHaveBeenCalledWith(0, SensorType.Battery);
        expect(device.getDeviceData()['Battery-0']).toStrictEqual(85);

        buttplugDevice.sensorRead.mockResolvedValue([]);
        await device.refresh();

        expect(device.getDeviceData()['Battery-0']).toStrictEqual(85);
    });

    it('skips sensor refresh when device has no SensorReadCmd', async () => {
        const buttplugDevice = createButtplugDevice({});

        await createDevice(buttplugDevice).refresh();

        expect(buttplugDevice.sensorRead).not.toHaveBeenCalled();
    });

    it.each([
        { name: 'sensors', messageAttributes: { SensorReadCmd: [sensor(SensorType.Battery, 0)] }, interval: 100 },
        { name: 'no sensors (actuator-only)', messageAttributes: {}, interval: undefined },
        { name: 'an empty list of sensors', messageAttributes: { SensorReadCmd: [] }, interval: undefined },
    ])('has the refresh interval $interval with $name', ({ messageAttributes, interval }) => {
        expect(createDevice(createButtplugDevice(messageAttributes)).getRefreshInterval).toBe(interval);
    });

    it('closes the device when the server removed it', async () => {
        const buttplugDevice = createButtplugDevice({});
        const device = createDevice(buttplugDevice);
        const [event, onRemoved] = buttplugDevice.on.mock.calls[0] ?? [];

        expect(event).toBe('deviceremoved');
        onRemoved?.();
        await vi.waitFor(() => expect(device.getState).toBe(DeviceState.closed));

        expect(buttplugDevice.off).toHaveBeenCalledExactlyOnceWith('deviceremoved', onRemoved);
    });
});
