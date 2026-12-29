import type { DeviceLogic, DeviceAttributes, UpdateHandlers } from '../../logic/deviceLogic.js';
import type { Estim2bCommand, EStim2bStatus } from './estim2bProtocol.js';
import type EStim2bProtocol from './estim2bProtocol.js';
import type DeviceTransport from '../../transport/deviceBidirectionalTransport.js';
import { getErrorFromDecodeResult } from '../deviceProtocol.js';
import { estim2bAttributesSchema, getPulseConfigForMode } from './estim2bAttributesSchema.js';
import type { EStim2bAttributesSchema, EStim2bAttributeValues, EStim2bBatteryStatus, PulseConfig } from './estim2bAttributesSchema.js';

/** Every command is answered with the full status, which becomes the attribute values. */
export default class EStim2bDeviceLogic implements DeviceLogic<EStim2bAttributesSchema>
{
    private static readonly TRANSPORT_TIMEOUT_MS = 250;
    private static readonly BATTERY_LEVEL_MAINS_THRESHOLD = 720;
    private static readonly BATTERY_LEVEL_FULL_THRESHOLD = 550;
    private static readonly BATTERY_LEVEL_MEDIUM_THRESHOLD = 525;
    private static readonly BATTERY_LEVEL_LOW_THRESHOLD = 500;

    public readonly type = 'estim2b';

    public readonly pollInterval = 175;

    private readonly protocol: EStim2bProtocol;

    private readonly transport: Pick<DeviceTransport, 'sendAndAwaitReceive'>;

    /** Set by `probe`. */
    private attributes: DeviceAttributes<EStim2bAttributesSchema> | undefined;

    private firmwareVersion: string | undefined;

    public constructor(protocol: EStim2bProtocol, transport: Pick<DeviceTransport, 'sendAndAwaitReceive'>) {
        this.protocol = protocol;
        this.transport = transport;
    }

    /** Builds the attribute values matching `estim2bAttributesSchema(pulseConfig)` from a device status. */
    public static attributeValuesFromStatus(status: EStim2bStatus, pulseConfig: PulseConfig): EStim2bAttributeValues {
        const attributes = {
            mode: status.currentMode,
            channelALevel: Math.round(status.channelALevel),
            channelBLevel: Math.round(status.channelBLevel),
            channelsJoined: status.channelsJoined,
            highPowerMode: status.powerMode === 'H',
            batteryStatus: EStim2bDeviceLogic.humanReadableBatteryLevel(status.batteryLevel),
        };

        if (pulseConfig.pulsePwmLabel === undefined) {
            return { ...attributes, pulseFrequency: Math.round(status.pulseFrequency) };
        }

        return { ...attributes, pulseFrequency: Math.round(status.pulseFrequency), pulsePwm: Math.round(status.pulsePwm) };
    }

    public static humanReadableBatteryLevel(adc: number): EStim2bBatteryStatus {
        if (adc > EStim2bDeviceLogic.BATTERY_LEVEL_MAINS_THRESHOLD) return 'mains';
        if (adc > EStim2bDeviceLogic.BATTERY_LEVEL_FULL_THRESHOLD) return 'full';
        if (adc > EStim2bDeviceLogic.BATTERY_LEVEL_MEDIUM_THRESHOLD) return 'medium';
        if (adc > EStim2bDeviceLogic.BATTERY_LEVEL_LOW_THRESHOLD) return 'low';
        return 'critical';
    }

    public get info(): { fwVersion?: string } {
        return { fwVersion: this.firmwareVersion };
    }

    /** @throws if the device doesn't answer with a valid status */
    public async probe(): Promise<boolean> {
        // the transport's default timeout, longer than the one of later commands
        const status = await this.sendCommand(this.protocol.createGetStatusCommand());
        this.firmwareVersion = status.firmwareVersion;
        this.applyStatus(status);

        return true;
    }

    public getAttributes(): DeviceAttributes<EStim2bAttributesSchema> {
        if (undefined === this.attributes) {
            throw new Error('The device has not been probed yet');
        }

        return this.attributes;
    }

    public updateHandlers(): UpdateHandlers<EStim2bAttributesSchema> {
        // The levels last: setting the power mode resets them to 0, and the output starts with the final settings
        return {
            mode: async (mode): Promise<void> => this.sendAndApplyStatus(this.protocol.createSetModeCommand(mode)),
            highPowerMode: async (highPowerMode): Promise<void> => this.sendAndApplyStatus(this.protocol.createSetPowerModeCommand(highPowerMode ? 'H' : 'L')),
            pulseFrequency: async (frequency): Promise<void> => this.sendAndApplyStatus(this.protocol.createSetPulseFrequencyCommand(frequency)),
            pulsePwm: async (pwm): Promise<void> => this.sendAndApplyStatus(this.protocol.createSetPulsePwmCommand(pwm)),
            channelALevel: async (level): Promise<void> => this.sendAndApplyStatus(this.protocol.createSetPowerCommand('A', level)),
            channelBLevel: async (level): Promise<void> => this.sendAndApplyStatus(this.protocol.createSetPowerCommand('B', level)),
        };
    }

    public async poll(): Promise<void> {
        await this.sendAndApplyStatus(this.protocol.createGetStatusCommand());
    }

    public async close(): Promise<void> {
        return Promise.resolve();
    }

    /** Replaces the attributes with the ones of the given status, with the schema of the mode if it changed. */
    private applyStatus(status: EStim2bStatus): void {
        const pulseConfig = getPulseConfigForMode(status.currentMode);
        const schema = status.currentMode === this.attributes?.values.mode ? this.attributes.schema : estim2bAttributesSchema(pulseConfig);

        this.attributes = { schema, values: EStim2bDeviceLogic.attributeValuesFromStatus(status, pulseConfig) };
    }

    private async sendAndApplyStatus(command: Estim2bCommand): Promise<void> {
        this.applyStatus(await this.sendCommand(command, EStim2bDeviceLogic.TRANSPORT_TIMEOUT_MS));
    }

    private async sendCommand(command: Estim2bCommand, timeoutMs?: number): Promise<EStim2bStatus>
    {
        const encodedMessage = this.protocol.encode(command);
        const response = await this.transport.sendAndAwaitReceive(encodedMessage, timeoutMs);
        const decodedResponse = this.protocol.decode(response);

        if ('error' in decodedResponse) {
            throw getErrorFromDecodeResult(decodedResponse.error, response);
        }

        return decodedResponse.message;
    }
}
