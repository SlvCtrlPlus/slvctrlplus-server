import { describe, expect, it } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { MockProxy } from 'vitest-mock-extended';
import ProtocolClient from '../../../../src/device/protocol/protocolClient.js';
import SlvCtrlProtocolV1 from '../../../../src/device/protocol/slvCtrlPlus/slvCtrlProtocolV1.js';
import type DeviceTransport from '../../../../src/device/transport/deviceBidirectionalTransport.js';

describe('ProtocolClient', () => {
    const command = { command: 'get', args: ['level'] };

    function createTransport(answer: string): MockProxy<DeviceTransport> {
        const transport = mock<DeviceTransport>();
        transport.sendAndAwaitReceive.mockResolvedValue(Buffer.from(answer));

        return transport;
    }

    it('sends the encoded command and returns the decoded response', async () => {
        const transport = createTransport('get level;value:5;status:ok');

        const response = await new ProtocolClient(new SlvCtrlProtocolV1(), transport).send(command, 175);

        expect(transport.sendAndAwaitReceive).toHaveBeenCalledExactlyOnceWith(Buffer.from('get level'), 175);
        expect(response).toMatchObject({ command: 'get level', data: { value: '5' }, result: { status: 'ok' } });
    });

    it('leaves the timeout to the transport if there is none', async () => {
        const transport = createTransport('get level;value:5;status:ok');

        await new ProtocolClient(new SlvCtrlProtocolV1(), transport).send(command);

        expect(transport.sendAndAwaitReceive).toHaveBeenCalledExactlyOnceWith(Buffer.from('get level'), undefined);
    });

    it('fails when the device does not answer', async () => {
        const transport = mock<DeviceTransport>();
        transport.sendAndAwaitReceive.mockRejectedValue(new Error('timed out'));

        await expect(new ProtocolClient(new SlvCtrlProtocolV1(), transport).send(command)).rejects.toThrow('timed out');
    });

    it('fails when the response can not be decoded', async () => {
        await expect(new ProtocolClient(new SlvCtrlProtocolV1(), createTransport('garbage')).send(command)).rejects.toThrow('Invalid frame');
    });

    it('fails when the response belongs to another command', async () => {
        await expect(new ProtocolClient(new SlvCtrlProtocolV1(), createTransport('get mode;value:5;status:ok')).send(command))
            .rejects.toThrow("Received response for another command. Sent: 'get level', received: 'get mode;value:5;status:ok'");
    });
});
