import type { DeviceLogic, DeviceLogicEventEmitter, DeviceAttributes, UpdateHandlers } from '../../logic/deviceLogic.js';
import type { PatternsMsgResponse, PowerStatusMsgResponse } from './zc95MessageFactory.js';
import type Zc95MessageFactory from './zc95MessageFactory.js';
import type { MsgResponse } from './zc95Protocol.js';
import type Zc95Protocol from './zc95Protocol.js';
import type DeviceReadableTransport from '../../transport/deviceReadableTransport.js';
import type MessageResponseHandler from '../messageResponseHandler.js';
import type Logger from '../../../logging/Logger.js';
import { zc95ActivePatternSchema, zc95AttributesSchema, zc95AttributesSchemaWithPowerLimits } from './zc95AttributesSchema.js';
import type {
    Zc95AttributesSchema,
    Zc95PowerChannels,
    Zc95StartedAttributeValues,
    Zc95StartedAttributesSchema,
    Zc95StartedWithPowerAttributeValues,
} from './zc95AttributesSchema.js';

/** Power channel keys as they appear in the nested `powerChannels` object. */
type PowerChannelKey = keyof Zc95PowerChannels;

type Zc95UpdateHandlers = UpdateHandlers<Zc95AttributesSchema>;

type PowerChannelsUpdate = Parameters<Zc95UpdateHandlers['powerChannels']>[0];

type PatternAttributesUpdate = Parameters<Zc95UpdateHandlers['patternAttributes']>[0];

type Zc95DeviceInfo = {
    fwVersion: string;
    /** Only reported by devices with fw >=2.0. */
    serialNumber?: string;
};

export default class Zc95DeviceLogic implements DeviceLogic<Zc95AttributesSchema>
{
    private static readonly PATTERN_LIST_RESPONSE_TIMEOUT_MS = 2000;
    private static readonly powerScaleFactor = 10;
    private static readonly powerChannelKeys: readonly PowerChannelKey[] = ['1', '2', '3', '4'];

    public readonly type = 'zc95';

    public readonly info: Zc95DeviceInfo;

    public readonly events: DeviceLogicEventEmitter;

    private readonly protocol: Zc95Protocol;

    private readonly msgFactory: Zc95MessageFactory;

    private readonly messageResponseHandler: MessageResponseHandler<Zc95Protocol>;

    private readonly logger: Logger;

    private attributes: DeviceAttributes<Zc95AttributesSchema>;

    private constructor(
        protocol: Zc95Protocol,
        transport: DeviceReadableTransport,
        msgFactory: Zc95MessageFactory,
        messageResponseHandler: MessageResponseHandler<Zc95Protocol>,
        info: Zc95DeviceInfo,
        patterns: PatternsMsgResponse['Patterns'],
        events: DeviceLogicEventEmitter,
        logger: Logger,
    ) {
        this.protocol = protocol;
        this.msgFactory = msgFactory;
        this.messageResponseHandler = messageResponseHandler;
        this.info = info;
        this.attributes = {
            schema: zc95AttributesSchema({ activePattern: zc95ActivePatternSchema(patterns), patternStarted: false }),
            values: { activePattern: 0, patternStarted: false },
        };
        this.events = events;
        this.logger = logger;

        transport.onReceive(data => this.onReceivedMessage(data));
    }

    /** @throws if the device doesn't answer */
    public static async create(
        protocol: Zc95Protocol,
        transport: DeviceReadableTransport,
        msgFactory: Zc95MessageFactory,
        messageResponseHandler: MessageResponseHandler<Zc95Protocol>,
        events: DeviceLogicEventEmitter,
        logger: Logger,
    ): Promise<Zc95DeviceLogic> {
        const { ZC95: fwVersion, SerialNo: serialNumber } = await messageResponseHandler.send(msgFactory.createGetVersionDetails());
        const { Patterns: patterns } = await messageResponseHandler.send(
            msgFactory.createGetPatterns(),
            Zc95DeviceLogic.PATTERN_LIST_RESPONSE_TIMEOUT_MS,
        );

        return new Zc95DeviceLogic(
            protocol, transport, msgFactory, messageResponseHandler, { fwVersion, serialNumber }, patterns, events, logger,
        );
    }

    public getAttributes(): DeviceAttributes<Zc95AttributesSchema> {
        return this.attributes;
    }

    public updateHandlers(): Zc95UpdateHandlers {
        return {
            activePattern: async (activePattern): Promise<void> => this.setAttributeActivePattern(activePattern),
            patternStarted: async (patternStarted): Promise<void> => this.setAttributePatternStarted(patternStarted),
            powerChannels: async (powerChannels): Promise<void> => this.setAttributePowerChannels(powerChannels),
            patternAttributes: async (patternAttributes): Promise<void> => this.setAttributePatternAttributes(patternAttributes),
        };
    }

    public async close(): Promise<void> {
        return Promise.resolve();
    }

    /** Narrows the values to the ones of a started pattern. Throws if pattern not running. */
    private getStartedAttributeValues(): Zc95StartedAttributeValues {
        const { values } = this.attributes;

        if (!('patternAttributes' in values)) {
            throw new Error('Pattern is not started');
        }

        return values;
    }

    private getStartedSchema(): Zc95StartedAttributesSchema {
        const { schema } = this.attributes;

        if (!Zc95DeviceLogic.isStartedSchema(schema)) {
            throw new Error('Pattern is not started');
        }

        return schema;
    }

    private async setAttributePatternAttributes(incoming: PatternAttributesUpdate): Promise<void> {
        const values = this.getStartedAttributeValues();
        const menuItems = this.getStartedSchema().properties.patternAttributes.properties;

        for (const [key, value] of Object.entries(incoming)) {
            if (value === undefined) {
                continue;
            }

            const menuItemId = parseInt(key, 10);
            const menuItem = menuItems[key];

            if (!menuItem) {
                throw new Error(`No menu item found for pattern attribute '${key}'`);
            }

            // min/max menu items are range properties, multi-choice ones may have no choices (no `oneOf`)
            const message = 'x-increment-step' in menuItem
                ? this.msgFactory.createPatternMinMaxChange(menuItemId, value)
                : this.msgFactory.createPatternMultiChoiceChange(menuItemId, value);
            Zc95DeviceLogic.assertOkResponse(await this.messageResponseHandler.send(message));

            values.patternAttributes[key] = value;
        }
    }

    private async setAttributePowerChannels(incoming: PowerChannelsUpdate): Promise<void> {
        const values = this.getStartedAttributeValues();

        if (!Zc95DeviceLogic.hasPowerChannels(values)) {
            throw new Error('Power channels are not yet available (waiting for first PowerStatus message)');
        }

        const merged = { ...values.powerChannels };

        for (const key of Zc95DeviceLogic.powerChannelKeys) {
            const value = incoming[key];

            if (value !== undefined) {
                merged[key] = value;
            }
        }

        const message = this.msgFactory.createSetPower(
            merged[1] * Zc95DeviceLogic.powerScaleFactor,
            merged[2] * Zc95DeviceLogic.powerScaleFactor,
            merged[3] * Zc95DeviceLogic.powerScaleFactor,
            merged[4] * Zc95DeviceLogic.powerScaleFactor,
        );

        Zc95DeviceLogic.assertOkResponse(await this.messageResponseHandler.send(message));

        // not on `values` from above: a PowerStatus received meanwhile replaced the values
        this.attributes = { schema: this.getStartedSchema(), values: { ...this.getStartedAttributeValues(), powerChannels: merged } };
    }

    private async setAttributeActivePattern(value: number): Promise<void> {
        const { values } = this.attributes;

        if (values.activePattern === value) {
            return;
        }

        if (values.patternStarted) {
            await this.setAttributePatternStarted(false);
        }

        this.attributes.values.activePattern = value;
    }

    private async setAttributePatternStarted(value: boolean): Promise<void> {
        const { schema, values: { activePattern, patternStarted } } = this.attributes;

        if (patternStarted === value) {
            return;
        }

        const activePatternSchema = schema.properties.activePattern;

        if (!value) {
            Zc95DeviceLogic.assertOkResponse(await this.messageResponseHandler.send(this.msgFactory.createPatternStop()));

            this.attributes = {
                schema: zc95AttributesSchema({ activePattern: activePatternSchema, patternStarted: false }),
                values: { activePattern, patternStarted: false },
            };

            return;
        }

        const patternDetails = await this.messageResponseHandler.send(this.msgFactory.createGetPatternDetails(activePattern));
        Zc95DeviceLogic.assertOkResponse(patternDetails);

        try {
            Zc95DeviceLogic.assertOkResponse(await this.messageResponseHandler.send(this.msgFactory.createPatternStart(activePattern)));
        } catch (e: unknown) {
            // the device may have started the pattern anyway (e.g. only its response got lost), and as the values say
            // stopped, it couldn't be stopped later on. The device answers ERROR if no pattern is running.
            await this.messageResponseHandler.send(this.msgFactory.createPatternStop()).catch(() => undefined);
            throw e;
        }

        const patternAttributes: Record<string, number> = {};
        for (const menuItem of patternDetails.MenuItems) {
            patternAttributes[String(menuItem.Id)] = menuItem.Default;
        }

        // No power channels until the device reports them with its first PowerStatus
        this.attributes = {
            schema: zc95AttributesSchema({
                activePattern: activePatternSchema,
                patternStarted: true,
                patternMenuItems: patternDetails.MenuItems,
                powerLimits: undefined,
            }),
            values: { activePattern, patternStarted: true, patternAttributes },
        };
    }

    private processPowerStatusMessage(msg: PowerStatusMsgResponse): void {
        const { schema, values } = this.attributes;

        if (!Zc95DeviceLogic.isStartedSchema(schema) || !('patternAttributes' in values)) {
            return;
        }

        const powerChannels: Zc95PowerChannels = { 1: 0, 2: 0, 3: 0, 4: 0 };
        const powerLimits: Zc95PowerChannels = { 1: 0, 2: 0, 3: 0, 4: 0 };

        for (const channel of msg.Channels) {
            const channelKey = String(channel.Channel);

            if (!Zc95DeviceLogic.isPowerChannelKey(channelKey)) {
                continue;
            }

            powerLimits[channelKey] = Math.floor(channel.PowerLimit / Zc95DeviceLogic.powerScaleFactor);
            powerChannels[channelKey] = Math.min(
                Math.floor(channel.MaxOutputPower / Zc95DeviceLogic.powerScaleFactor),
                powerLimits[channelKey],
            );
        }

        this.attributes = { schema: zc95AttributesSchemaWithPowerLimits(schema, powerLimits), values: { ...values, powerChannels } };
        this.events.emit('attributesChanged');
    }

    private onReceivedMessage(data: Buffer): void
    {
        const decodedMessage = this.protocol.decode(data);

        if ('error' in decodedMessage) {
            this.logger.error(`Could not decode message`, decodedMessage.error);
            return;
        }

        const { message } = decodedMessage;

        if (Zc95DeviceLogic.isPowerStatusMessage(message)) {
            // Not right away: it may arrive together with the response to a command (the first one does with the
            // response to PatternStart), whose handler has to finish first
            setImmediate(() => {
                this.processPowerStatusMessage(message);
            });
        }
    }

    /** Narrows the values of a started pattern to the branch with powerChannels. */
    private static hasPowerChannels(values: Zc95StartedAttributeValues): values is Zc95StartedWithPowerAttributeValues {
        return 'powerChannels' in values;
    }

    private static isStartedSchema(schema: Zc95AttributesSchema): schema is Zc95StartedAttributesSchema {
        return 'patternAttributes' in schema.properties;
    }

    private static isPowerChannelKey(key: string): key is PowerChannelKey {
        return Zc95DeviceLogic.powerChannelKeys.some(channelKey => channelKey === key);
    }

    private static isPowerStatusMessage(msg: MsgResponse): msg is PowerStatusMsgResponse {
        return msg.MsgId === -1 && msg.Type === 'PowerStatus';
    }

    private static assertOkResponse(response: MsgResponse): void
    {
        if (response.Result !== 'OK') {
            const error = response.Error ?? '';
            throw new Error(`Device response is not OK, but ${response.Result}: ${error}`);
        }
    }
}
