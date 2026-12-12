import { Exclude, Expose } from 'class-transformer';
import type { UpdateHandlers, DeviceInfo } from '../../device.js';
import type { PowerStatusMsgResponse } from './zc95MessageFactory.js';
import type Zc95MessageFactory from './zc95MessageFactory.js';
import type { NoDeviceConfig } from '../../deviceConfig.js';
import PeripheralDevice from '../../peripheralDevice.js';
import type { MsgResponse } from './zc95Protocol.js';
import type Zc95Protocol from './zc95Protocol.js';
import type BidirectionalDeviceTransport from '../../transport/deviceBidirectionalTransport.js';
import type MessageResponseHandler from '../messageResponseHandler.js';
import type Logger from '../../../logging/Logger.js';
import type EventEmitter from 'events';
import { zc95AttributesSchema, zc95AttributesSchemaWithPowerLimits } from './zc95AttributesSchema.js';
import type {
    Zc95AttributesSchema,
    Zc95AttributeValues,
    Zc95PowerChannels,
    Zc95StartedAttributes,
    Zc95StartedAttributesSchema,
    Zc95StartedWithPowerAttributes,
} from './zc95AttributesSchema.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

export enum Zc95DevicePowerChannelIndex {
    One = 1,
    Two = 2,
    Three = 3,
    Four = 4,
}

export type { Zc95AttributeValues } from './zc95AttributesSchema.js';

/** Power channel keys as they appear in the nested `powerChannels` object. */
type PowerChannelKey = keyof Zc95PowerChannels;

type Zc95UpdateHandlers = UpdateHandlers<Zc95AttributesSchema>;

type PowerChannelsUpdate = Parameters<Zc95UpdateHandlers['powerChannels']>[0];

type PatternAttributesUpdate = Parameters<Zc95UpdateHandlers['patternAttributes']>[0];

@Exclude()
export default class Zc95Device extends PeripheralDevice<Zc95Protocol, Zc95AttributesSchema>
{
    private static readonly powerScaleFactor = 10;

    private static readonly powerChannelKeys: readonly PowerChannelKey[] = ['1', '2', '3', '4'];

    @Expose()
    // eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
    private readonly fwVersion: string;

    private readonly msgFactory: Zc95MessageFactory;

    private readonly messageResponseHandler: MessageResponseHandler<Zc95Protocol>;

    // eslint-disable-next-line @typescript-eslint/max-params
    public constructor(
        deviceInfo: DeviceInfo,
        fwVersion: string,
        protocol: Zc95Protocol,
        transport: BidirectionalDeviceTransport,
        attributesSchema: Zc95AttributesSchema,
        attributes: Zc95AttributeValues,
        config: NoDeviceConfig,
        msgFactory: Zc95MessageFactory,
        messageResponseHandler: MessageResponseHandler<Zc95Protocol>,
        validatorFactory: JsonSchemaValidatorFactory,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        super(deviceInfo, protocol, transport, attributesSchema, attributes, validatorFactory, config, eventEmitter, logger);
        this.fwVersion = fwVersion;
        this.msgFactory = msgFactory;

        this.transport.onReceive(data => this.onReceivedMessage(data));
        this.messageResponseHandler = messageResponseHandler;
    }

    protected override updateHandlers(): Zc95UpdateHandlers {
        return {
            activePattern: async (activePattern): Promise<void> => this.setAttributeActivePattern(activePattern),
            patternStarted: async (patternStarted): Promise<void> => this.setAttributePatternStarted(patternStarted),
            powerChannels: async (powerChannels): Promise<void> => this.setAttributePowerChannels(powerChannels),
            patternAttributes: async (patternAttributes): Promise<void> => this.setAttributePatternAttributes(patternAttributes),
        };
    }

    /** Narrows attributes to started state. Throws if pattern not running. */
    private getStartedAttributes(): Zc95StartedAttributes {
        if (!('patternAttributes' in this.data)) {
            throw new Error('Pattern is not started');
        }

        return this.data;
    }

    private getStartedSchema(): Zc95StartedAttributesSchema {
        const schema = this.dataSchema;

        if (!Zc95Device.isStartedSchema(schema)) {
            throw new Error('Pattern is not started');
        }

        return schema;
    }

    private async setAttributePatternAttributes(incoming: PatternAttributesUpdate): Promise<void> {
        const attrs = this.getStartedAttributes();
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
            Zc95Device.assertOkResponse(await this.messageResponseHandler.send(message));

            attrs.patternAttributes[key] = value;
        }
    }

    private async setAttributePowerChannels(incoming: PowerChannelsUpdate): Promise<void> {
        const attrs = this.getStartedAttributes();

        if (!Zc95Device.hasPowerChannels(attrs)) {
            throw new Error('Power channels are not yet available (waiting for first PowerStatus message)');
        }

        const merged = { ...attrs.powerChannels };

        for (const key of Zc95Device.powerChannelKeys) {
            const value = incoming[key];

            if (value !== undefined) {
                merged[key] = value;
            }
        }

        const message = this.msgFactory.createSetPower(
            merged[1] * Zc95Device.powerScaleFactor,
            merged[2] * Zc95Device.powerScaleFactor,
            merged[3] * Zc95Device.powerScaleFactor,
            merged[4] * Zc95Device.powerScaleFactor,
        );

        Zc95Device.assertOkResponse(await this.messageResponseHandler.send(message));

        attrs.powerChannels = merged;
    }

    private async setAttributeActivePattern(value: number): Promise<void> {
        if (this.data.activePattern === value) {
            return;
        }

        if (this.data.patternStarted) {
            await this.setAttributePatternStarted(false);
        }

        this.data.activePattern = value;
    }

    private async setAttributePatternStarted(value: boolean): Promise<void> {
        if (this.data.patternStarted === value) {
            return;
        }

        const { activePattern } = this.data;
        const activePatternSchema = this.dataSchema.properties.activePattern;

        if (!value) {
            Zc95Device.assertOkResponse(await this.messageResponseHandler.send(this.msgFactory.createPatternStop()));

            this.data = { activePattern, patternStarted: false };
            this.setSchema(zc95AttributesSchema({ activePattern: activePatternSchema, patternStarted: false }));

            return;
        }

        const patternDetails = await this.messageResponseHandler.send(this.msgFactory.createGetPatternDetails(activePattern));
        Zc95Device.assertOkResponse(patternDetails);

        try {
            Zc95Device.assertOkResponse(await this.messageResponseHandler.send(this.msgFactory.createPatternStart(activePattern)));
        } catch (e: unknown) {
            // the device may have started the pattern anyway (e.g. only its response got lost), and as the data says
            // stopped, it couldn't be stopped later on. The device answers ERROR if no pattern is running.
            await this.messageResponseHandler.send(this.msgFactory.createPatternStop()).catch(() => undefined);
            throw e;
        }

        const patternAttributes: Record<string, number> = {};
        for (const menuItem of patternDetails.MenuItems) {
            patternAttributes[String(menuItem.Id)] = menuItem.Default;
        }

        // No power channels until the device reports them with its first PowerStatus
        this.data = { activePattern, patternStarted: true, patternAttributes };
        this.setSchema(zc95AttributesSchema({
            activePattern: activePatternSchema,
            patternStarted: true,
            patternMenuItems: patternDetails.MenuItems,
            powerLimits: undefined,
        }));
    }

    private processPowerStatusMessage(msg: PowerStatusMsgResponse): void {
        if (!('patternAttributes' in this.data)) {
            return;
        }

        const powerChannels: Zc95PowerChannels = { 1: 0, 2: 0, 3: 0, 4: 0 };
        const powerLimits: Zc95PowerChannels = { 1: 0, 2: 0, 3: 0, 4: 0 };

        for (const channel of msg.Channels) {
            const channelKey = String(channel.Channel);

            if (!Zc95Device.isPowerChannelKey(channelKey)) {
                continue;
            }

            powerLimits[channelKey] = Math.floor(channel.PowerLimit / Zc95Device.powerScaleFactor);
            powerChannels[channelKey] = Math.min(
                Math.floor(channel.MaxOutputPower / Zc95Device.powerScaleFactor),
                powerLimits[channelKey],
            );
        }

        this.data = { ...this.data, powerChannels };
        this.setSchema(zc95AttributesSchemaWithPowerLimits(this.getStartedSchema(), powerLimits));
    }

    private onReceivedMessage(data: Buffer): void
    {
        const decodedMessage = this.protocol.decode(data);

        if ('error' in decodedMessage) {
            this.logger.error(`Could not decode message`, decodedMessage.error);
            return;
        }

        const { message } = decodedMessage;

        if (Zc95Device.isPowerStatusMessage(message)) {
            this.enqueue(() => {
                this.processPowerStatusMessage(message);
            });
        }
    }

    /** Narrows started attributes to the branch with powerChannels. */
    private static hasPowerChannels(attrs: Zc95StartedAttributes): attrs is Zc95StartedWithPowerAttributes {
        return 'powerChannels' in attrs;
    }

    private static isStartedSchema(schema: Zc95AttributesSchema): schema is Zc95StartedAttributesSchema {
        return 'patternAttributes' in schema.properties;
    }

    private static isPowerChannelKey(key: string): key is PowerChannelKey {
        return Zc95Device.powerChannelKeys.some(channelKey => channelKey === key);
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
