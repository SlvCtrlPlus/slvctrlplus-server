import { Exclude } from 'class-transformer';
import type EventEmitter from 'events';
import type { DeviceUpdate, DeviceUpdateResult, DeviceInfo, UpdateHandlers } from '../../device.js';
import { DeviceEvent } from '../../device.js';
import type { NoDeviceConfig } from '../../deviceConfig.js';
import type { Peripheral } from '@stoprocent/noble';
import type Logger from '../../../logging/Logger.js';
import BleDevice from '../../bleDevice.js';
import type MessageResponseHandler from '../messageResponseHandler.js';
import AiroticProtocol from './airoticProtocol.js';
import type { AiroticProtocolMessageWithoutResponse } from './airoticProtocol.js';
import { sleep } from '../../../util/async.js';
import type BleUartDeviceTransport from '../../transport/bleDeviceTransport.js';
import { HALF_FACTOR, MIN_AS_SECONDS, SECOND_AS_MILLISECONDS } from '../../../util/numbers.js';
import { hasExactLength } from '../../../util/typeUtils.js';
import { BYTE_MAX } from '../../../util/numbers.js';
import type { AiroticAttributesSchema, AiroticAttributeValues, BpmTrend } from './airoticAttributesSchema.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

const BREATH_WINDOW_MS = 60_000;
const BREATH_TIMEOUT_MS = 20_000;
const BPM_TREND_INTERVALS = 6;
const BPM_TREND_THRESHOLD = 0.10;
const DEFAULT_REST_COLOR = `0,0,${BYTE_MAX}`;
const DEFAULT_BREATH_IN_COLOR = `${BYTE_MAX},0,128`;
const SLEEP_BETWEEN_COMMANDS_MS = 100;
const COLOR_CHANNELS = 3;

export type AiroticDeviceNotifications = {
    colorChange: {
        colorType: 'breathInColor' | 'restColor';
    };
};

@Exclude()
export default class AiroticDevice extends BleDevice<AiroticAttributesSchema, AiroticDeviceNotifications>
{
    private static readonly BREATHS_MIN_SAMPLE_COUNT = 2;

    private readonly messageResponseHandler: MessageResponseHandler<AiroticProtocol>;

    private readonly transport: BleUartDeviceTransport;

    private readonly breathTimestamps: number[] = [];

    private breathTimeoutHandle: ReturnType<typeof setTimeout> | null = null;

    private rebootRequested = false;

    public constructor(
        deviceInfo: DeviceInfo,
        peripheral: Peripheral,
        transport: BleUartDeviceTransport,
        messageResponseHandler: MessageResponseHandler<AiroticProtocol>,
        attributesSchema: AiroticAttributesSchema,
        attributes: AiroticAttributeValues,
        validatorFactory: JsonSchemaValidatorFactory,
        config: NoDeviceConfig,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        super(deviceInfo, peripheral, attributesSchema, attributes, validatorFactory, config, eventEmitter, logger);

        this.transport = transport;
        this.messageResponseHandler = messageResponseHandler;

        this.transport.onReceive(data => this.onReceiveTransportData(data));
    }

    public override async doClose(): Promise<void> {
        try {
            await super.doClose();
            await this.transport.close();
        } finally {
            // after the transport is closed, so a breath received meanwhile can't start a new timeout
            if (this.breathTimeoutHandle !== null) {
                clearTimeout(this.breathTimeoutHandle);
                this.breathTimeoutHandle = null;
            }
        }
    }

    public override async updateDeviceData(
        update: DeviceUpdate<AiroticAttributesSchema>,
    ): Promise<DeviceUpdateResult<AiroticAttributeValues>> {
        const result = await super.updateDeviceData(update);

        if (this.rebootRequested) {
            await this.close();
        }

        return result;
    }

    protected override updateHandlers(): UpdateHandlers<AiroticAttributesSchema> {
        return {
            restColor: async (color): Promise<void> => {
                await this.sendColor(AiroticProtocol.createSelectRestColorMessage(), color);
                this.data.restColor = color;
            },
            breathInColor: async (color): Promise<void> => {
                await this.sendColor(AiroticProtocol.createSelectBreathInColorMessage(), color);
                this.data.breathInColor = color;
            },
            resetColors: async (resetColors): Promise<void> => {
                if (!resetColors) {
                    return;
                }

                await this.messageResponseHandler.send(AiroticProtocol.createResetColorsMessage());
                this.data.restColor = DEFAULT_REST_COLOR;
                this.data.breathInColor = DEFAULT_BREATH_IN_COLOR;
            },
            reboot: async (reboot): Promise<void> => {
                if (!reboot) {
                    return;
                }

                await this.messageResponseHandler.send(AiroticProtocol.createRebootMessage());
                await sleep(SLEEP_BETWEEN_COMMANDS_MS);
                this.rebootRequested = true;
            },
        };
    }

    private async sendColor(selectColorMessage: AiroticProtocolMessageWithoutResponse, color: string): Promise<void> {
        const { r, g, b } = AiroticDevice.parseColor(color);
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

        this.logger.trace(`Received data from device ${this.deviceId}: ${dataStr}`);

        this.emit(DeviceEvent.deviceNotification, {
            type: 'colorChange',
            data: {
                colorType: dataStr === '*B' ? 'breathInColor' : 'restColor',
            },
        });

        if (dataStr === '*B') {
            const breathTimestamp = Date.now();
            this.resetBreathTimeout();
            this.enqueue(() => {
                this.recordBreath(breathTimestamp);
            });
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
            this.enqueue(() => {
                this.breathTimestamps.length = 0;
                delete this.data.breathsPerMin;
                delete this.data.bpmTrend;
            });
        }, BREATH_TIMEOUT_MS);
    }

    private recalculateBreathsPerMin(now: number): void {
        const cutoff = now - BREATH_WINDOW_MS;

        let first = this.breathTimestamps[0];

        while (first !== undefined && first < cutoff) {
            this.breathTimestamps.shift();
            first = this.breathTimestamps[0];
        }

        if (this.breathTimestamps.length < AiroticDevice.BREATHS_MIN_SAMPLE_COUNT) {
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

        this.data.breathsPerMin = bpm;
        this.data.bpmTrend = this.recalculateBpmTrend();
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
}
