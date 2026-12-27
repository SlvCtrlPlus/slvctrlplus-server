import type { EventEmitter } from 'events';
import type { DeviceLogic, DeviceLogicEventMap, DeviceLogicState, UpdateHandlers } from '../../logic/deviceLogic.js';
import type Logger from '../../../logging/Logger.js';
import type MessageResponseHandler from '../messageResponseHandler.js';
import AiroticProtocol from './airoticProtocol.js';
import type { AiroticProtocolMessageWithoutResponse } from './airoticProtocol.js';
import { sleep } from '../../../util/async.js';
import type BleUartDeviceTransport from '../../transport/bleDeviceTransport.js';
import { HALF_FACTOR, MIN_AS_SECONDS, SECOND_AS_MILLISECONDS } from '../../../util/numbers.js';
import { hasExactLength } from '../../../util/typeUtils.js';
import { BYTE_MAX } from '../../../util/numbers.js';
import airoticAttributesSchema from './airoticAttributesSchema.js';
import type { AiroticAttributesSchema, AiroticAttributeValues, BpmTrend } from './airoticAttributesSchema.js';
import { hsvByteToRgb } from '../../../util/color.js';

const BREATH_WINDOW_MS = 60_000;
const BREATH_TIMEOUT_MS = 20_000;
const BPM_TREND_INTERVALS = 6;
const BPM_TREND_THRESHOLD = 0.10;
const DEFAULT_REST_COLOR = `0,0,${BYTE_MAX}`;
const DEFAULT_BREATH_IN_COLOR = `${BYTE_MAX},0,128`;
const SLEEP_BETWEEN_COMMANDS_MS = 100;
const COLOR_CHANNELS = 3;
const HANDSHAKE_TIMEOUT_MS = 500;

export type AiroticDeviceNotifications = {
    colorChange: {
        colorType: 'breathInColor' | 'restColor';
    };
};

type AiroticEventMap = DeviceLogicEventMap<AiroticDeviceNotifications>;

/** Read-only for clients, but the logic sets them. */
type AiroticValues = { -readonly [K in keyof AiroticAttributeValues]: AiroticAttributeValues[K] };

export default class AiroticDeviceLogic implements DeviceLogic<AiroticAttributesSchema, AiroticDeviceNotifications>
{
    private static readonly BREATHS_MIN_SAMPLE_COUNT = 2;

    public readonly type = 'airotic';

    public readonly info = {};

    public readonly events: EventEmitter<AiroticEventMap>;

    private readonly messageResponseHandler: MessageResponseHandler<AiroticProtocol>;

    private readonly logger: Logger;

    private readonly schema = airoticAttributesSchema();

    private readonly values: AiroticValues;

    private readonly breathTimestamps: number[] = [];

    private breathTimeoutHandle: ReturnType<typeof setTimeout> | null = null;

    private closed = false;

    /**
     * @param manufacturerData of the BLE advertisement, has the current colors
     */
    public constructor(
        messageResponseHandler: MessageResponseHandler<AiroticProtocol>,
        transport: Pick<BleUartDeviceTransport, 'onReceive'>,
        manufacturerData: Buffer | undefined,
        events: EventEmitter<AiroticEventMap>,
        logger: Logger,
    ) {
        this.messageResponseHandler = messageResponseHandler;
        this.events = events;
        this.logger = logger;
        this.values = AiroticDeviceLogic.parseAdvertisedColors(manufacturerData);

        transport.onReceive(data => this.onReceiveTransportData(data));
    }

    public async probe(): Promise<boolean> {
        try {
            const answer = await this.messageResponseHandler.send(AiroticProtocol.createHelloMessage(), HANDSHAKE_TIMEOUT_MS);
            this.logger.debug(`Received handshake answer: ${answer}`);

            return true;
        } catch (e: unknown) {
            this.logger.info(`Handshake failed: ${e instanceof Error ? e.message : String(e)}`);

            return false;
        }
    }

    public getState(): DeviceLogicState<AiroticAttributesSchema> {
        return { schema: this.schema, values: this.values };
    }

    public updateHandlers(): UpdateHandlers<AiroticAttributesSchema> {
        return {
            restColor: async (color): Promise<void> => {
                await this.sendColor(AiroticProtocol.createSelectRestColorMessage(), color);
                this.values.restColor = color;
            },
            breathInColor: async (color): Promise<void> => {
                await this.sendColor(AiroticProtocol.createSelectBreathInColorMessage(), color);
                this.values.breathInColor = color;
            },
            resetColors: async (resetColors): Promise<void> => {
                if (!resetColors) {
                    return;
                }

                await this.messageResponseHandler.send(AiroticProtocol.createResetColorsMessage());
                this.values.restColor = DEFAULT_REST_COLOR;
                this.values.breathInColor = DEFAULT_BREATH_IN_COLOR;
            },
            reboot: async (reboot): Promise<void> => {
                if (!reboot) {
                    return;
                }

                await this.messageResponseHandler.send(AiroticProtocol.createRebootMessage());
                await sleep(SLEEP_BETWEEN_COMMANDS_MS);
                this.events.emit('disconnect');
            },
        };
    }

    public async close(): Promise<void> {
        this.closed = true;

        if (this.breathTimeoutHandle !== null) {
            clearTimeout(this.breathTimeoutHandle);
            this.breathTimeoutHandle = null;
        }

        return Promise.resolve();
    }

    private async sendColor(selectColorMessage: AiroticProtocolMessageWithoutResponse, color: string): Promise<void> {
        const { r, g, b } = AiroticDeviceLogic.parseColor(color);
        await this.messageResponseHandler.send(selectColorMessage);
        await sleep(SLEEP_BETWEEN_COMMANDS_MS);
        await this.messageResponseHandler.send(AiroticProtocol.createSetColorMessage(r, g, b));
    }

    private onReceiveTransportData(data: Buffer): void {
        const dataStr = data.toString('utf-8');
        if ('*B' !== dataStr && '*R' !== dataStr) {
            return;
        }

        // *B = Breath In Color, *R = Rest Color

        this.logger.trace(`Received data: ${dataStr}`);

        this.events.emit('notification', {
            type: 'colorChange',
            data: {
                colorType: dataStr === '*B' ? 'breathInColor' : 'restColor',
            },
        });

        // after close, a breath must not start a timeout `close` can't clear anymore
        if (dataStr === '*B' && !this.closed) {
            this.resetBreathTimeout();
            this.recordBreath(Date.now());
            this.events.emit('change');
        }
    }

    private recordBreath(timestamp: number): void {
        this.breathTimestamps.push(timestamp);
        this.recalculateBreathsPerMin(timestamp);
    }

    private resetBreathTimeout(): void {
        if (this.breathTimeoutHandle !== null) {
            clearTimeout(this.breathTimeoutHandle);
        }

        this.breathTimeoutHandle = setTimeout(() => {
            this.breathTimeoutHandle = null;
            this.breathTimestamps.length = 0;
            delete this.values.breathsPerMin;
            delete this.values.bpmTrend;
            this.events.emit('change');
        }, BREATH_TIMEOUT_MS);
    }

    private recalculateBreathsPerMin(now: number): void {
        const cutoff = now - BREATH_WINDOW_MS;

        let first = this.breathTimestamps[0];

        while (first !== undefined && first < cutoff) {
            this.breathTimestamps.shift();
            first = this.breathTimestamps[0];
        }

        if (this.breathTimestamps.length < AiroticDeviceLogic.BREATHS_MIN_SAMPLE_COUNT) {
            return;
        }

        const timestamps = this.breathTimestamps;
        const firstTimestamp = timestamps[0];
        const lastTimestamp = timestamps[timestamps.length - 1];

        if (undefined === firstTimestamp || undefined === lastTimestamp) {
            return;
        }

        const windowMs = lastTimestamp - firstTimestamp;
        const n = timestamps.length - 1;

        const bpm = Math.round(((MIN_AS_SECONDS * SECOND_AS_MILLISECONDS * n) / windowMs) * 10) / 10;

        this.values.breathsPerMin = bpm;
        this.values.bpmTrend = this.recalculateBpmTrend();
    }

    private recalculateBpmTrend(): BpmTrend | undefined {
        const ts = this.breathTimestamps;

        // Need BPM_TREND_INTERVALS intervals = BPM_TREND_INTERVALS + 1 timestamps
        if (ts.length < BPM_TREND_INTERVALS + 1) {
            return undefined;
        }

        const relevant = ts.slice(-(BPM_TREND_INTERVALS + 1));
        const intervals: number[] = [];
        let previous = relevant[0];

        if (previous === undefined) {
            return undefined;
        }

        for (const current of relevant.slice(1)) {
            intervals.push(current - previous);
            previous = current;
        }

        const half = intervals.length * HALF_FACTOR;
        const prevIntervals = intervals.slice(0, half);
        const recentIntervals = intervals.slice(half);

        const avgPrev = prevIntervals.reduce((a, b) => a + b, 0) / prevIntervals.length;
        const avgRecent = recentIntervals.reduce((a, b) => a + b, 0) / recentIntervals.length;

        // Shorter interval = faster breathing, so change sign is inverted
        const change = (avgRecent - avgPrev) / avgPrev;

        if (change < -BPM_TREND_THRESHOLD) return 'up';
        if (change > BPM_TREND_THRESHOLD) return 'down';
        return 'stable';
    }

    private static parseColor(value: string): { r: number, g: number, b: number } {
        const channels = value.split(',');

        if (!hasExactLength(channels, COLOR_CHANNELS)) {
            throw new Error(`Invalid color format: expected ${COLOR_CHANNELS} components, got ${channels.length}`);
        }

        const [r, g, b] = channels.map(c => {
            const channelNumber = parseInt(c, 10);

            if (isNaN(channelNumber) || channelNumber < 0 || channelNumber > BYTE_MAX) {
                throw new Error(`Invalid color channel value: ${c}`);
            }

            return channelNumber;
        });

        if (r === undefined || g === undefined || b === undefined) {
            throw new Error(`Could not parse color value: ${value}`);
        }

        return { r, g, b };
    }

    /**
     * Parses colors broadcast in the BLE advertising manufacturer data payload, so
     * initial rest/breath-in colors can be reflected without needing a UART round-trip.
     * Byte layout (0-indexed): 3 = colorStart.h, 4 = colorStart.s, 5 = colorTarget.h, 6 = colorTarget.s
     */
    private static parseAdvertisedColors(manufacturerData: Buffer | undefined): AiroticValues {
        const minManufacutrerDataLength = 7;

        if (undefined === manufacturerData || manufacturerData.length < minManufacutrerDataLength) {
            return {};
        }

        const [, , , colorStartH, colorStartS, colorTargetH, colorTargetS] = manufacturerData;

        if (colorStartH === undefined || colorStartS === undefined || colorTargetH === undefined || colorTargetS === undefined) {
            return {};
        }

        const target = hsvByteToRgb(colorTargetH, colorTargetS, BYTE_MAX);
        const start = hsvByteToRgb(colorStartH, colorStartS, BYTE_MAX);

        return {
            restColor: `${start.r},${start.g},${start.b}`,
            breathInColor: `${target.r},${target.g},${target.b}`,
        };
    }
}
