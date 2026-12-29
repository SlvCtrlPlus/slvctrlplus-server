import type DeviceTransport from '../transport/deviceBidirectionalTransport.js';
import type DeviceProtocol from './deviceProtocol.js';
import type { MessageWithResponse } from './deviceProtocol.js';
import { getErrorFromDecodeResult } from './deviceProtocol.js';

/**
 * Sends the commands of a protocol to devices answering them one by one, so the next thing received is the answer. For devices
 * also sending messages by themselves, see `MessageResponseHandler`.
 */
export default class ProtocolClient<TCommand, TResponse>
{
    private readonly protocol: DeviceProtocol<MessageWithResponse<TCommand, TResponse>>;

    private readonly transport: DeviceTransport;

    public constructor(protocol: DeviceProtocol<MessageWithResponse<TCommand, TResponse>>, transport: DeviceTransport) {
        this.protocol = protocol;
        this.transport = transport;
    }

    /**
     * @param timeoutMs the default of the transport if missing
     * @throws if the device doesn't answer in time, or with something else than a response to `command`
     */
    public async send(command: TCommand, timeoutMs?: number): Promise<TResponse> {
        const encodedCommand = this.protocol.encode(command);
        const response = await this.transport.sendAndAwaitReceive(encodedCommand, timeoutMs);
        const decodedResponse = this.protocol.decode(response);

        if ('error' in decodedResponse) {
            throw getErrorFromDecodeResult(decodedResponse.error, response);
        }

        if (!this.protocol.isResponseMatchingMessage(decodedResponse.message, { message: command, responseType: undefined })) {
            throw new Error(`Received response for another command. Sent: '${encodedCommand.toString()}', received: '${response.toString()}'`);
        }

        return decodedResponse.message;
    }
}
