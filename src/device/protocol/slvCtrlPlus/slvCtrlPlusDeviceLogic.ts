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

/** Its attributes are described by the device, so the schema is only known at runtime. */
export default class SlvCtrlPlusDeviceLogic implements DeviceLogic
{
    private static readonly HANDSHAKE_TIMEOUT_MS = 250;
    private static readonly HANDSHAKE_MAX_ATTEMPTS = 4;

    public readonly type = 'slvCtrlPlus';

    public readonly info: SlvCtrlPlusDeviceInfo;

    public readonly pollInterval = 100;

    private readonly transport: DeviceTransport;

    private readonly logger: Logger;

    private readonly protocol: SlvCtrlProtocol;

    private readonly attributes: DeviceAttributes;

    private constructor(protocol: SlvCtrlProtocol, transport: DeviceTransport, info: SlvCtrlPlusDeviceInfo, schema: TObject, logger: Logger) {
        this.protocol = protocol;
        this.transport = transport;
        this.info = info;
        // the values are unknown until the first `status`
        this.attributes = { schema, values: {} };
        this.logger = logger;
    }

    /** @throws if the device doesn't answer, or not as a SlvCtrl+ device */
    public static async create(transport: DeviceTransport, logger: Logger): Promise<SlvCtrlPlusDeviceLogic> {
        await SlvCtrlPlusDeviceLogic.performHandshake(transport, logger);

        const { protocol, info } = await SlvCtrlPlusDeviceLogic.introduce(transport, logger);
        const { data } = await SlvCtrlPlusDeviceLogic.sendCommand(protocol, transport, { command: 'attributes', args: [] });

        return new SlvCtrlPlusDeviceLogic(protocol, transport, info, protocol.parseAttributesSchema(data), logger);
    }

    public getAttributes(): DeviceAttributes {
        return this.attributes;
    }

    /** One handler per writable attribute of the schema. */
    public updateHandlers(): UpdateHandlers<TObject> {
        return Object.fromEntries(Object.entries(this.attributes.schema.properties)
            .filter(([, property]) => property.readOnly !== true)
            .map(([key]) => [key, async (value: unknown): Promise<void> => this.setAttribute(key, value)]));
    }

    public async poll(): Promise<void> {
        const response = await this.send({ command: 'status', args: [] });

        for (const [attrKey, rawValue] of Object.entries(response.data)) {
            if (!this.hasValue(attrKey)) {
                continue;
            }

            if ('' === rawValue) {
                this.attributes.values[attrKey] = undefined;
                continue;
            }

            this.storeResponseValue(attrKey, rawValue);
        }
    }

    public async close(): Promise<void> {
        return Promise.resolve();
    }

    /** Whether the device reports a value for `key`: it's an attribute, and not a write-only one. */
    private hasValue(key: string): boolean {
        const { properties } = this.attributes.schema;

        return Object.hasOwn(properties, key) && true !== properties[key]?.writeOnly;
    }

    private async setAttribute(key: string, value: unknown): Promise<void> {
        const response = await this.send({
            command: 'set',
            args: [key, typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value)],
        });

        if ('value' in response.data && this.hasValue(key)) {
            this.storeResponseValue(key, response.data.value);
        }
    }

    private async send(command: SlvCtrlProtocolCommand): Promise<SlvCtrlProtocolResponse> {
        return SlvCtrlPlusDeviceLogic.sendCommand(this.protocol, this.transport, command);
    }

    private storeResponseValue(key: string, raw: string): void {
        const { values } = this.attributes;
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
        const type: unknown = this.attributes.schema.properties[key]?.type;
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

    private static async performHandshake(transport: DeviceTransport, logger: Logger): Promise<void> {
        for (let attempt = 1; ; attempt++) {
            try {
                await transport.sendAndAwaitReceive(Buffer.from('clear'), SlvCtrlPlusDeviceLogic.HANDSHAKE_TIMEOUT_MS);
                return;
            } catch (e: unknown) {
                logger.info(`Handshake attempt ${attempt} failed: ${normalizeError(e).message}`);

                if (attempt === SlvCtrlPlusDeviceLogic.HANDSHAKE_MAX_ATTEMPTS) {
                    throw e;
                }
            }
        }
    }

    /** The format of the answer tells the protocol the device speaks. */
    private static async introduce(
        transport: DeviceTransport,
        logger: Logger,
    ): Promise<{ protocol: SlvCtrlProtocol, info: SlvCtrlPlusDeviceInfo }> {
        const response = await transport.sendAndAwaitReceive(Buffer.from('introduce'), SlvCtrlProtocol.transportTimeoutMs);
        const protocol = SlvCtrlPlusDeviceLogic.detectProtocol(response.toString('utf-8'), logger);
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

    private static detectProtocol(introduction: string, logger: Logger): SlvCtrlProtocol {
        if (/^introduce;([^,;]+),(\d+),(\d+)$/.test(introduction)) {
            logger.info('SlvCtrl protocol <V1 detected');
            return new SlvCtrlProtocolLegacy();
        }

        return new SlvCtrlProtocolV1();
    }

    private static async sendCommand(
        protocol: SlvCtrlProtocol,
        transport: DeviceTransport,
        command: SlvCtrlProtocolCommand,
    ): Promise<SlvCtrlProtocolResponse> {
        const encodedCommand = protocol.encode(command);
        const response = await transport.sendAndAwaitReceive(encodedCommand, SlvCtrlProtocol.transportTimeoutMs);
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
}
