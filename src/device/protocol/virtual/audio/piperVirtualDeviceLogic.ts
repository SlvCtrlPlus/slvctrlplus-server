import type { ChildProcessByStdio } from 'node:child_process';
import Speaker from 'speaker';
import fs from 'fs';
import type { Readable, Writable } from 'stream';
import type { DeviceLogic, DeviceAttributes, UpdateHandlers } from '../../../logic/deviceLogic.js';
import type Logger from '../../../../logging/Logger.js';
import { logError } from '../../../../util/error.js';
import { spawnProcess } from '../../../../util/process.js';
import type { PiperVirtualDeviceConfig } from './piperVirtualDeviceConfig.js';
import DevNullStream from '../../../../util/devNullStream.js';
import { VIRTUAL_DEVICE_FIRMWARE_VERSION, VIRTUAL_DEVICE_TYPE } from '../virtualDeviceInfo.js';
import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { BITS_PER_BYTE } from '../../../../util/numbers.js';
import { strProperty, boolProperty, writeOnlyProperty } from '../../../attribute/attributeSchema.js';

const PiperModelMetadataSchema = Type.Object({
    num_speakers: Type.Optional(Type.Number()),
    sample_width: Type.Optional(Type.Number()),
    audio: Type.Optional(Type.Object({
        sample_rate: Type.Optional(Type.Number()),
    })),
});

type PiperModelMetadata = Static<typeof PiperModelMetadataSchema>;

type PiperProcess = ChildProcessByStdio<Writable, Readable, Readable>;

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const piperAttributesSchema = () => Type.Object({
    text: writeOnlyProperty(strProperty({ label: 'Text' })),
    queuing: boolProperty({ label: 'Queuing enabled' }),
}, { additionalProperties: false });

type PiperAttributesSchema = ReturnType<typeof piperAttributesSchema>;

export default class PiperVirtualDeviceLogic implements DeviceLogic<PiperAttributesSchema> {
    private static readonly stdoutDrainIdleTimeoutMs = 500;

    public readonly type = VIRTUAL_DEVICE_TYPE;

    public readonly info = { deviceModel: 'piper', fwVersion: VIRTUAL_DEVICE_FIRMWARE_VERSION };

    private readonly logger: Logger;

    private readonly schema = piperAttributesSchema();

    private queuing = false;

    private piperProcess?: PiperProcess;
    private speaker?: Speaker;
    private readonly speakerOptions: Speaker.Options;
    private speakerCoolDown = false;

    /** Texts waiting to be sent to piper (only the latest one unless queuing is enabled). */
    private pendingTexts: string[] = [];

    private constructor(piperProcess: PiperProcess, speakerOptions: Speaker.Options, logger: Logger) {
        this.piperProcess = piperProcess;
        this.speakerOptions = speakerOptions;
        this.logger = logger;
    }

    /** @throws if piper can't be started */
    public static async create(config: PiperVirtualDeviceConfig, logger: Logger): Promise<PiperVirtualDeviceLogic> {
        try {
            const modelJson = await PiperVirtualDeviceLogic.readModelJson(config.model, logger);
            const speakerOptions = PiperVirtualDeviceLogic.createSpeakerOptionsFromModelMetadata(modelJson, logger);
            const piperProcess = await PiperVirtualDeviceLogic.startPiper(config, logger);

            return new PiperVirtualDeviceLogic(piperProcess, speakerOptions, logger);
        } catch (e: unknown) {
            logError(logger, 'Could not start piper', e);

            throw e;
        }
    }

    public getAttributes(): DeviceAttributes<PiperAttributesSchema> {
        return { schema: this.schema, values: { queuing: this.queuing } };
    }

    /** `queuing` first, so a text sent together with it is queued according to the new setting. */
    public updateHandlers(): UpdateHandlers<PiperAttributesSchema> {
        return {
            queuing: async (queuing): Promise<void> => {
                this.queuing = queuing;

                return Promise.resolve();
            },
            // text is write-only: it's queued, not part of the values
            text: async (text): Promise<void> => {
                if (undefined === this.piperProcess) {
                    throw new Error('Piper is not running');
                }

                const { queuing } = this;
                this.pendingTexts = queuing ? [...this.pendingTexts, text] : [text];

                // If queuing is disabled, we must destroy speaker to end output and wait until the
                // stdout of piper process is drained (see stopPlayback() for details) before sending
                if (queuing || !this.stopPlayback(() => this.sendPendingTexts())) {
                    this.sendPendingTexts();
                }

                return Promise.resolve();
            },
        };
    }

    public async close(): Promise<void> {
        this.stopPlayback();

        if (this.piperProcess !== undefined) {
            this.piperProcess.stdin.destroy();
            this.piperProcess.kill();
            this.piperProcess = undefined;
        }

        return Promise.resolve();
    }

    private sendPendingTexts(): void {
        if (undefined === this.piperProcess || this.speakerCoolDown || 0 === this.pendingTexts.length) {
            return;
        }

        this.startPlayback();

        if (this.piperProcess.stdin.destroyed) {
            this.logger.error('Piper process stdin is not writable.');
            this.stopPlayback();
            this.piperProcess = undefined;
            return;
        }

        for (const text of this.pendingTexts) {
            this.logger.debug(`Send to piper process: ${text}`);
            this.piperProcess.stdin.write(text + '\n');
        }

        this.pendingTexts = [];
    }

    private startPlayback(): void {
        if (undefined === this.piperProcess || undefined !== this.speaker) {
            return;
        }

        this.logger.debug('New speaker started');

        this.speaker = new Speaker(this.speakerOptions);

        this.piperProcess.stdout.pipe(this.speaker);
    }

    /** @param onDrained called once piper's remaining output has been drained after stopping */
    private stopPlayback(onDrained?: () => void): boolean {
        if (undefined === this.piperProcess || undefined === this.speaker) {
            return false;
        }

        this.piperProcess.stdout.unpipe();
        const devNull = new DevNullStream(PiperVirtualDeviceLogic.stdoutDrainIdleTimeoutMs);
        devNull.on('idle', () => {
            this.speakerCoolDown = false;
            this.piperProcess?.stdout.unpipe();
            onDrained?.();
        });
        this.piperProcess.stdout.pipe(devNull);
        this.speaker.end();
        this.speaker.destroy();
        this.speaker = undefined;
        this.speakerCoolDown = true;

        this.logger.debug('Speaker stopped');

        return true;
    }

    private static async startPiper(config: PiperVirtualDeviceConfig, logger: Logger): Promise<PiperProcess> {
        const piperProcess = await spawnProcess(
            config.binary ?? 'piper',
            ['--model', config.model, '--output-raw'],
            {
                env: { ...process.env, PIPER_NO_PLAYER: '1' },
                stdio: ['pipe', 'pipe', 'pipe'],
                detached: true,
            },
        );

        piperProcess.stderr.on('data', (data: Buffer) => {
            logger.error('Piper stderr: %s', data.toString());
        });

        piperProcess.stdin.on('error', (err: Error) => {
            logger.error('Piper stdin error:', err);
        });

        logger.info(`Piper started with model: ${config.model}`);

        return piperProcess;
    }

    private static createSpeakerOptionsFromModelMetadata(metadata: PiperModelMetadata | undefined, logger: Logger): Speaker.Options {
        let channels = 1;

        if (undefined === metadata?.num_speakers) {
            logger.warn(`Channels missing from piper model metadata file, falling back to ${channels}`);
        } else {
            channels = metadata.num_speakers;
        }

        let bitDepth = 16;

        if (undefined === metadata?.sample_width) {
            logger.warn(`Bit depth missing from piper model metadata file, falling back to ${bitDepth}`);
        } else {
            bitDepth = metadata.sample_width * BITS_PER_BYTE;
        }

        let sampleRate = 22050;

        if (undefined === metadata?.audio?.sample_rate) {
            logger.warn(`Sample rate from piper model metadata file, falling back to ${sampleRate}`);
        } else {
            sampleRate = metadata.audio.sample_rate
            ;
        }

        return {
            channels,
            bitDepth,
            sampleRate,
        };
    }

    private static async readModelJson(modelFilePath: string, logger: Logger): Promise<PiperModelMetadata | undefined> {
        const metadataFilePath = `${modelFilePath}.json`;

        try {
            const fileContent = await fs.promises.readFile(metadataFilePath, 'utf-8');
            const json: unknown = JSON.parse(fileContent);

            if (!Value.Check(PiperModelMetadataSchema, json)) {
                logger.warn(`Metadata file '${metadataFilePath}' has an unexpected shape. Ignoring it.`);
                return undefined;
            }

            logger.info(`Successfully read metadata for Piper model from '${metadataFilePath}'`);

            return json;
        } catch (e: unknown) {
            if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'ENOENT') {
                logger.warn(`Could not read Piper model metadata file '${metadataFilePath}'`);
                return undefined;
            }

            throw e;
        }
    }
}
