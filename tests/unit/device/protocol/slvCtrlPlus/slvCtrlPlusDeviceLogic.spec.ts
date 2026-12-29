import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import { EventEmitter } from 'events';
import SlvCtrlPlusDeviceLogic from '../../../../../src/device/protocol/slvCtrlPlus/slvCtrlPlusDeviceLogic.js';
import Device from '../../../../../src/device/device.js';
import type DeviceBidirectionalTransport from '../../../../../src/device/transport/deviceBidirectionalTransport.js';
import type Logger from '../../../../../src/logging/Logger.js';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import AttributesValidator from '../../../../../src/device/attribute/attributesValidator.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

describe('SlvCtrlPlusDeviceLogic', () => {
    type Answers = Record<string, string | Error>;

    const INTRODUCTION = 'introduce;type:et312,fw:10000,protocol:10001;status:ok';

    function createTransport(answers: Answers): MockProxy<DeviceBidirectionalTransport> {
        const transport = mock<DeviceBidirectionalTransport>();
        transport.sendAndAwaitReceive.mockImplementation(async (data) => {
            const answer = answers[data.toString()] ?? new Error(`no answer to '${data.toString()}'`);

            return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(Buffer.from(answer));
        });

        return transport;
    }

    function createLogger(): MockProxy<Logger> {
        const logger = mock<Logger>();
        logger.child.mockReturnValue(logger);

        return logger;
    }

    /** The device with the given attributes (V1 protocol). `answers` can be changed later to answer differently. */
    async function createDevice(attributes: string, answers: Answers): Promise<{ device: Device, transport: MockProxy<DeviceBidirectionalTransport> }> {
        Object.assign(answers, { clear: 'clear', introduce: INTRODUCTION, attributes: `attributes;${attributes};status:ok` });
        const transport = createTransport(answers);
        const logic = await SlvCtrlPlusDeviceLogic.create(transport, createLogger());
        transport.sendAndAwaitReceive.mockClear();

        const device = new Device(
            { deviceId: DeviceId.create('foo-bar-baz'), deviceName: 'Aston Martin', provider: 'dummy', connectedSince: new Date() },
            logic,
            new AttributesValidator(createValidatorFactory(), createLogger()),
            new EventEmitter(),
            createLogger(),
        );

        return { device, transport };
    }

    describe('create', () => {
        it('reads model, versions and attributes from the device', async () => {
            const logic = await SlvCtrlPlusDeviceLogic.create(createTransport({
                clear: 'clear',
                introduce: INTRODUCTION,
                attributes: 'attributes;level:rw[int(0..99)];status:ok',
            }), createLogger());

            expect(logic.info).toStrictEqual({ deviceModel: 'et312', fwVersion: 10000, protocolVersion: 10001 });
            expect(logic.getAttributes().schema.properties).toHaveProperty('level.maximum', 99);
        });

        it('speaks the legacy protocol with a device introducing itself in its format', async () => {
            const logic = await SlvCtrlPlusDeviceLogic.create(createTransport({
                clear: 'clear',
                introduce: 'introduce;et312,10000,10000',
                attributes: 'attributes;level:rw[0-99]',
            }), createLogger());

            expect(logic.info).toStrictEqual({ deviceModel: 'et312', fwVersion: 10000, protocolVersion: 10000 });
            expect(logic.getAttributes().schema.properties).toHaveProperty('level.maximum', 99);
        });

        it('tries the handshake again when it is not answered', async () => {
            const transport = createTransport({ clear: 'clear', introduce: INTRODUCTION, attributes: 'attributes;;status:ok' });
            transport.sendAndAwaitReceive.mockRejectedValueOnce(new Error('timed out'));

            await expect(SlvCtrlPlusDeviceLogic.create(transport, createLogger())).resolves.toBeInstanceOf(SlvCtrlPlusDeviceLogic);
        });

        it('fails after 4 handshakes without an answer', async () => {
            const transport = createTransport({ clear: new Error('timed out') });

            await expect(SlvCtrlPlusDeviceLogic.create(transport, createLogger())).rejects.toThrow('timed out');
            expect(transport.sendAndAwaitReceive).toHaveBeenCalledTimes(4);
        });

        it('fails when the introduction misses a field', async () => {
            const transport = createTransport({ clear: 'clear', introduce: 'introduce;type:et312;status:ok' });

            await expect(SlvCtrlPlusDeviceLogic.create(transport, createLogger())).rejects.toThrow('Missing required device info fields');
        });
    });

    it('returns error for non-existing attribute in update', async () => {
        const { device, transport } = await createDevice('', {});

        const result = await device.updateDeviceData({ nonExistent: false });

        expect(result.errors).toStrictEqual([{ path: '/nonExistent', reason: 'invalid', message: 'is not an attribute of the device' }]);
        expect(transport.sendAndAwaitReceive).not.toHaveBeenCalled();
    });

    it.each([
        { name: 'bool', valueToSet: false, protocolValue: '0' },
        { name: 'str', valueToSet: 'foo', protocolValue: 'foo' },
    ])('sets value for $name attribute successfully', async ({ name, valueToSet, protocolValue }) => {
        const command = `set ${name} ${protocolValue}`;
        const { device } = await createDevice(`${name}:rw[${name}]`, { [command]: `${command};value:${protocolValue};status:ok` });

        const result = await device.updateDeviceData({ [name]: valueToSet });

        expect(result.errors).toHaveLength(0);
        expect(device.getDeviceData()[name]).toStrictEqual(valueToSet);
    });

    it('sends write-only attribute without storing it in the device data', async () => {
        const { device, transport } = await createDevice('fire:wo[bool]', { 'set fire 1': 'set fire 1;value:1;status:ok' });

        const result = await device.updateDeviceData({ fire: true });

        expect(result.errors).toHaveLength(0);
        expect(transport.sendAndAwaitReceive).toHaveBeenCalled();
        expect(device.getDeviceData()).not.toHaveProperty('fire');
    });

    it('fails to set attribute: device does not answer', async () => {
        const { device } = await createDevice('bool:rw[bool]', { 'set bool 1': new Error('task timed out (>175ms)') });

        const result = await device.updateDeviceData({ bool: true });

        expect(result.errors).toStrictEqual([{ path: '/bool', reason: 'failed', message: 'task timed out (>175ms)' }]);
    });

    it('fails to set attribute: device reports the command as failed', async () => {
        const { device } = await createDevice('bool:rw[bool]', { 'set bool 1': 'set bool 1;;status:error,reason:busy' });

        const result = await device.updateDeviceData({ bool: true });

        expect(result.errors).toStrictEqual([{ path: '/bool', reason: 'failed', message: "Command 'set bool 1' failed. Result: error, Reason: busy" }]);
    });

    it('has no values until the first refresh', async () => {
        const { device } = await createDevice('level:rw[int(0..99)]', {});

        expect(device.getDeviceData()).toStrictEqual({});
    });

    it('ignores values of unknown and write-only attributes on refresh', async () => {
        const { device } = await createDevice('level:rw[int(0..99)],fire:wo[bool]', { status: 'status;level:5,fire:1,unknown:3,toString:4;status:ok' });

        await device.refresh();

        expect(device.getDeviceData()).toStrictEqual({ level: 5 });
    });

    it('updates attribute values on refresh', async () => {
        const { device } = await createDevice('bool:rw[bool],str:rw[str]', { status: 'status;bool:1,str:hello;status:ok' });

        await device.refresh();

        expect(device.getDeviceData()).toStrictEqual({ bool: true, str: 'hello' });
    });

    it('sets attribute value to undefined when response data value is empty string', async () => {
        const answers: Answers = { status: 'status;bool:1;status:ok' };
        const { device } = await createDevice('bool:rw[bool]', answers);
        await device.refresh();
        expect(device.getDeviceData().bool).toBe(true);

        answers.status = 'status;bool:;status:ok';
        await device.refresh();

        expect(device.getDeviceData().bool).toBeUndefined();
    });

    it.each([
        { name: 'non-numeric', raw: 'abc' },
        { name: 'non-integer', raw: '1.5' },
    ])('keeps the previous value when the device reports a $name value for an integer attribute', async ({ raw }) => {
        const answers: Answers = { status: 'status;level:5;status:ok' };
        const { device } = await createDevice('level:rw[int]', answers);
        await device.refresh();

        answers.status = `status;level:${raw};status:ok`;
        await device.refresh();

        expect(device.getDeviceData().level).toStrictEqual(5);
    });

    it('ignores unknown attributes in refresh response', async () => {
        const { device } = await createDevice('bool:rw[bool]', { status: 'status;bool:1,unknownAttr:something;status:ok' });

        await device.refresh();

        expect(device.getDeviceData()).toStrictEqual({ bool: true });
    });
});
