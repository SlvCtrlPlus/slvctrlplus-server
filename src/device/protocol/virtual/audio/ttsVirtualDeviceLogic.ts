import say from 'say';
import { Type } from '@sinclair/typebox';
import type { DeviceLogic, DeviceAttributes, UpdateHandlers } from '../../../logic/deviceLogic.js';
import type Logger from '../../../../logging/Logger.js';
import type { TtsVirtualDeviceConfig } from './ttsVirtualDeviceConfig.js';
import { strProperty, boolProperty, intProperty, readOnlyProperty, writeOnlyProperty } from '../../../attribute/attributeSchema.js';
import { VIRTUAL_DEVICE_FIRMWARE_VERSION, VIRTUAL_DEVICE_TYPE } from '../virtualDeviceInfo.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const ttsAttributesSchema = () => Type.Object({
    text: writeOnlyProperty(strProperty({ label: 'Text' })),
    speaking: readOnlyProperty(boolProperty({ label: 'Currently speaking' })),
    queuing: boolProperty({ label: 'Queuing enabled' }),
    queueLength: readOnlyProperty(intProperty({ label: 'Queue length' })),
}, { additionalProperties: false });

type TtsAttributesSchema = ReturnType<typeof ttsAttributesSchema>;

export default class TtsVirtualDeviceLogic implements DeviceLogic<TtsAttributesSchema> {
    public readonly type = VIRTUAL_DEVICE_TYPE;

    public readonly info = { deviceModel: 'tts', fwVersion: VIRTUAL_DEVICE_FIRMWARE_VERSION };

    /** Speech progress is only read by the device when polled. */
    public readonly pollInterval = 175;

    private readonly config: TtsVirtualDeviceConfig;

    private readonly logger: Logger;

    private readonly schema = ttsAttributesSchema();

    private queuing = false;

    private ttsEntries: string[] = [];

    /** Identifies the text being spoken, so the callback of a stopped text is ignored. */
    private currentSpeech: number | undefined;

    private speechCounter = 0;

    public constructor(config: TtsVirtualDeviceConfig, logger: Logger) {
        this.config = config;
        this.logger = logger;
    }

    public async probe(): Promise<boolean> {
        return Promise.resolve(true);
    }

    public getAttributes(): DeviceAttributes<TtsAttributesSchema> {
        return {
            schema: this.schema,
            values: { speaking: undefined !== this.currentSpeech, queuing: this.queuing, queueLength: this.ttsEntries.length },
        };
    }

    /** `queuing` first, so a text sent together with it is queued according to the new setting. */
    public updateHandlers(): UpdateHandlers<TtsAttributesSchema> {
        return {
            queuing: async (queuing): Promise<void> => {
                this.queuing = queuing;

                return Promise.resolve();
            },
            // text is write-only: it's queued, not part of the values
            text: async (text): Promise<void> => {
                if (!this.queuing) {
                    this.ttsEntries = [];
                    this.stopSpeaking();
                }

                this.ttsEntries.push(text);
                this.speakNext();

                return Promise.resolve();
            },
        };
    }

    public async close(): Promise<void> {
        this.ttsEntries = [];
        this.stopSpeaking();

        return Promise.resolve();
    }

    private speakNext(): void {
        if (undefined !== this.currentSpeech) {
            return;
        }

        const textToSpeak = this.ttsEntries.shift();

        if (undefined === textToSpeak) {
            return;
        }

        const speech = ++this.speechCounter;
        this.currentSpeech = speech;

        say.speak(textToSpeak, this.config.voice, 1, (err: string) => {
            if (err) {
                this.logger.error(`Could not speak text: ${err}`);
            }

            if (speech === this.currentSpeech) {
                this.currentSpeech = undefined;
                this.speakNext();
            }
        });
    }

    private stopSpeaking(): void {
        if (undefined === this.currentSpeech) {
            return;
        }

        this.currentSpeech = undefined;
        say.stop();
    }
}
