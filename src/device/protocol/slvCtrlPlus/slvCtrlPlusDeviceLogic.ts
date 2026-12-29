import type { TObject } from '@sinclair/typebox';
import type { DeviceLogic, DeviceAttributes, UpdateHandlers } from '../../logic/deviceLogic.js';
import type DeviceTransport from '../../transport/deviceBidirectionalTransport.js';
import type Logger from '../../../logging/Logger.js';
import { normalizeError } from '../../../util/typeUtils.js';
import { getErrorFromDecodeResult } from '../deviceProtocol.js';
import SlvCtrlProtocol from './slvCtrlProtocol.js';
import type { SlvCtrlProtocolCommand, SlvCtrlProtocolResponse } from './slvCtrlProtocol.js';
import SlvCtrlProtocolLegacy from './slvCtrlProtocolLegacy.js';
import SlvCtrlProtocolV1 from './slvCtrlProtocolV1.js';

type SlvCtrlPlusDeviceInfo = {
    deviceModel: string;
    fwVersion: number;
    protocolVersion: number;
};

/** What the device told about itself in `probe`. */
type ProbedDevice = {
    protocol: SlvCtrlProtocol;
    info: SlvCtrlPlusDeviceInfo;
    state: DeviceAttributes;
};

/** Its attributes are described by the device, so the schema is only known at runtime. */
export default class SlvCtrlPlusDeviceLogic implements DeviceLogic
{
    private static readonly HANDSHAKE_TIMEOUT_MS = 250;
    private static readonly HANDSHAKE_MAX_ATTEMPTS = 4;

    public readonly type = 'slvCtrlPlus';

    public readonly pollInterval = 100;

    private readonly transport: Pick<DeviceTransport, 'sendAndAwaitReceive'>;

    private readonly logger: Logger;

    private probedDevice: ProbedDevice | undefined;

    public constructor(transport: Pick<DeviceTransport, 'sendAndAwaitReceive'>, logger: Logger) {
        this.transport = transport;
        this.logger = logger;
    }

    public get info(): SlvCtrlPlusDeviceInfo {
        return this.getProbedDevice().info;
    }

    /** @throws if the device doesn't answer, or not as a SlvCtrl+ device */
    public async probe(): Promise<boolean> {
        await this.performHandshake();

        const { protocol, info } = await this.introduce();
        const { data } = await this.send(protocol, { command: 'attributes', args: [] });

        this.probedDevice = { protocol, info, state: protocol.getAttributes(data) };

        return true;
    }

    public getAttributes(): DeviceAttributes {
        return this.getProbedDevice().state;
    }

    /** One handler per writable attribute of the schema. */
    public updateHandlers(): UpdateHandlers<TObject> {
        return Object.fromEntries(Object.entries(this.getAttributes().schema.properties)
            .filter(([, property]) => property.readOnly !== true)
            .map(([key]) => [key, async (value: unknown): Promise<void> => this.setAttribute(key, value)]));
    }

    public async poll(): Promise<void> {
        const { protocol, state } = this.getProbedDevice();
        const response = await this.send(protocol, { command: 'status', args: [] });

        for (const [attrKey, rawValue] of Object.entries(response.data)) {
            if (!(attrKey in state.values)) {
                continue;
            }

            if ('' === rawValue) {
                state.values[attrKey] = undefined;
                continue;
            }

            this.storeResponseValue(attrKey, rawValue);
        }
    }

    public async close(): Promise<void> {
        return Promise.resolve();
    }

    private getProbedDevice(): ProbedDevice {
        if (undefined === this.probedDevice) {
            throw new Error('The device has not been probed yet');
        }

        return this.probedDevice;
    }

    private async performHandshake(): Promise<void> {
        for (let attempt = 1; ; attempt++) {
            try {
                await this.transport.sendAndAwaitReceive(Buffer.from('clear'), SlvCtrlPlusDeviceLogic.HANDSHAKE_TIMEOUT_MS);
                return;
            } catch (e: unknown) {
                this.logger.info(`Handshake attempt ${attempt} failed: ${normalizeError(e).message}`);

                if (attempt === SlvCtrlPlusDeviceLogic.HANDSHAKE_MAX_ATTEMPTS) {
                    throw e;
                }
            }
        }
    }

    /** The format of the answer tells the protocol the device speaks. */
    private async introduce(): Promise<Pick<ProbedDevice, 'protocol' | 'info'>> {
        const response = await this.transport.sendAndAwaitReceive(Buffer.from('introduce'), SlvCtrlProtocol.transportTimeoutMs);
        const protocol = this.detectProtocol(response.toString('utf-8'));
        const decodedResponse = protocol.decode(response);

        if ('error' in decodedResponse) {
            throw getErrorFromDecodeResult(decodedResponse.error, response);
        }

        const { data, result } = decodedResponse.message;

        if (result.status !== 'ok') {
            throw new Error(`Could not retrieve device information: ${result.reason ?? 'unknown'}`);
        }

        const { fw, protocol: rawProtocolVersion, type: deviceModel } = data;

        if (undefined === fw || undefined === rawProtocolVersion || undefined === deviceModel) {
            throw new Error(`Missing required device info fields: fw='${fw}', protocol='${rawProtocolVersion}', type='${deviceModel}'`);
        }

        const fwVersion = Number.parseInt(fw, 10);
        const protocolVersion = Number.parseInt(rawProtocolVersion, 10);

        if (Number.isNaN(fwVersion) || Number.isNaN(protocolVersion)) {
            throw new Error(`Invalid version payload: fw='${fw}', protocol='${rawProtocolVersion}'`);
        }

        return { protocol, info: { deviceModel, fwVersion, protocolVersion } };
    }

    private detectProtocol(introduction: string): SlvCtrlProtocol {
        if (/^introduce;([^,;]+),(\d+),(\d+)$/.test(introduction)) {
            this.logger.info('SlvCtrl protocol <V1 detected');
            return new SlvCtrlProtocolLegacy();
        }

        return new SlvCtrlProtocolV1();
    }

    private async setAttribute(key: string, value: unknown): Promise<void> {
        const { protocol, state } = this.getProbedDevice();
        const response = await this.send(protocol, {
            command: 'set',
            args: [key, typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value)],
        });

        // Write-only attributes are not part of the state
        if ('value' in response.data && true !== state.schema.properties[key]?.writeOnly) {
            this.storeResponseValue(key, response.data.value);
        }
    }

    private async send(protocol: SlvCtrlProtocol, command: SlvCtrlProtocolCommand): Promise<SlvCtrlProtocolResponse> {
        const encodedCommand = protocol.encode(command);
        const response = await this.transport.sendAndAwaitReceive(encodedCommand, SlvCtrlProtocol.transportTimeoutMs);
        const decodedResponse = protocol.decode(response);

        if ('error' in decodedResponse) {
            throw getErrorFromDecodeResult(decodedResponse.error, response);
        }

        const { message } = decodedResponse;

        if (encodedCommand.toString('utf-8') !== message.command) {
            throw new Error(`Received response for unexpected command. Expected: ${command.command}, Received: ${message.command}`);
        }

        if (message.result.status !== 'ok') {
            throw new Error(`Command '${command.command}' failed. Result: ${message.result.status}, Reason: ${message.result.reason ?? 'unknown'}`);
        }

        return message;
    }

    private storeResponseValue(key: string, raw: string): void {
        const { values } = this.getAttributes();
        const value = this.parseResponseValue(key, raw);

        if (undefined === value) {
            this.logger.warn(`Ignoring invalid value '${raw}' reported for attribute '${key}'`);
            return;
        }

        values[key] = value;
    }

    /**
     * Parse a string value from the protocol response into the type the schema has for the given key.
     * Falls back to generic parsing (number → string) when the schema has no type for it.
     * Returns undefined if the value doesn't match the expected type.
     */
    private parseResponseValue(key: string, raw: string): unknown {
        const type: unknown = this.getAttributes().schema.properties[key]?.type;
        const num = Number(raw);
        const isNumber = '' !== raw && !Number.isNaN(num);

        switch (type) {
            case 'boolean':
                return raw === '1' || raw === 'true';
            case 'integer':
                return isNumber && Number.isInteger(num) ? num : undefined;
            case 'number':
                return isNumber ? num : undefined;
            case 'string':
                return raw;
            default:
                return isNumber ? num : raw;
        }
    }
}
