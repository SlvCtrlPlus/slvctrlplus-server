import VirtualDeviceLogic from '../virtualDeviceLogic.js';
import type { VirtualDeviceSetup, VirtualDeviceUpdateHandlers } from '../virtualDeviceLogic.js';
import say from 'say';
import type Logger from '../../../../logging/Logger.js';
import type { TtsVirtualDeviceConfig } from './ttsVirtualDeviceConfig.js';
import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';
import { strProperty, boolProperty, intProperty, readOnlyProperty, writeOnlyProperty } from '../../../attribute/attributeSchema.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const ttsAttributesSchema = () => Type.Object({
    text: writeOnlyProperty(strProperty({ label: 'Text' })),
    speaking: readOnlyProperty(boolProperty({ label: 'Currently speaking' })),
    queuing: boolProperty({ label: 'Queuing enabled' }),
    queueLength: readOnlyProperty(intProperty({ label: 'Queue length' })),
}, { additionalProperties: false });

type TtsAttributesSchema = ReturnType<typeof ttsAttributesSchema>;
type TtsAttributeValues = Static<TtsAttributesSchema>;

export default class TtsVirtualDeviceLogic extends VirtualDeviceLogic<
    TtsAttributesSchema,
    TtsVirtualDeviceConfig
> {
    private static readonly REFRESH_INTERVAL_MS = 175;

    private ttsEntries: string[] = [];

    /** Identifies the text being spoken, so the callback of a stopped text is ignored. */
    private currentSpeech: number | undefined;

    private speechCounter = 0;

    private readonly logger: Logger;

    public constructor(config: TtsVirtualDeviceConfig, logger: Logger) {
        super(config);
        this.logger = logger.child({ name: TtsVirtualDeviceLogic.name });
    }

    /** Speech progress is only reported to clients with the refresh event. */
    public override get refreshInterval(): number {
        return TtsVirtualDeviceLogic.REFRESH_INTERVAL_MS;
    }

    /** `queuing` first, so a text sent together with it is queued according to the new setting. */
    public override updateHandlers(): VirtualDeviceUpdateHandlers<TtsAttributesSchema> {
        return {
            queuing: async (queuing, data) => Promise.resolve({ ...data, queuing }),
            // text is write-only: it's queued, not part of the device data
            text: async (text, data): Promise<TtsAttributeValues> => {
                if (!data.queuing) {
                    this.ttsEntries = [];
                    this.stopSpeaking();
                }

                this.ttsEntries.push(text);
                this.speakNext();

                return this.refresh(data);
            },
        };
    }

    public override async close(): Promise<void> {
        this.ttsEntries = [];
        this.stopSpeaking();

        return Promise.resolve();
    }

    public override async refresh(data: TtsAttributeValues): Promise<TtsAttributeValues> {
        return Promise.resolve({ ...data, speaking: undefined !== this.currentSpeech, queueLength: this.ttsEntries.length });
    }

    public override configureDevice(): VirtualDeviceSetup<TtsAttributesSchema> {
        return {
            schema: ttsAttributesSchema(),
            data: {
                speaking: false,
                queuing: false,
                queueLength: 0,
            },
        };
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
