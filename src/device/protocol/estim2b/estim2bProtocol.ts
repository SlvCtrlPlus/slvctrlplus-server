import { hasExactLength } from '../../../util/typeUtils.js';
import type { DecodeResult, InferMessage, MessageWithResponse } from '../deviceProtocol.js';
import type DeviceProtocol from '../deviceProtocol.js';

export type EStim2bStatus = {
    batteryLevel: number;
    channelALevel: number;
    channelBLevel: number;
    pulseFrequency: number;
    pulsePwm: number;
    currentMode: EStim2bMode;
    powerMode: EStim2PowerMode;
    channelsJoined: boolean;
    firmwareVersion: string;
};

export type EStim2Channel = 'A' | 'B';
export type EStim2PowerMode = 'H' | 'L';

export enum EStim2bMode
{
    pulse = 0, // Pulse Rate, Pulse Feel
    bounce = 1, // Bounce Rate, Pulse Feel
    continuous = 2, // Pulse Feel
    aSplit = 3, // B Pulse Rate, Pulse Feel
    bSplit = 4, // A Pulse Rate, Pulse Feel
    wave = 5, // Flow, Granularity
    waterfall = 6, // Flow, Granularity
    squeeze = 7, // Pulse Speed, Feel
    milk = 8, // Pulse Speed, Feel
    throb = 9, // Range
    thrust = 10, // Range
    random = 11, // Range, Pulse Feel
    step = 12, // Step Size, Pulse Feel
    training = 13, // Jump Size, Pulse Feel
}

type Estim2bPowerModeCommand = EStim2PowerMode;
type Estim2bChannelCommand = `${EStim2Channel}${number}`;
type Estim2bModeCommand = `M${number}`;
type Estim2bSetPulseFrequencyCommand = `C${number}`;
type Estim2bSetPulsePwmCommand = `D${number}`;
type Estim2bPowerZeroCommand = 'K';
type Estim2bResetCommand = 'E';
type EStim2bGetStatusCommand = '';

export type Estim2bCommand =
    | Estim2bPowerModeCommand
    | Estim2bChannelCommand
    | Estim2bModeCommand
    | EStim2bGetStatusCommand
    | Estim2bSetPulseFrequencyCommand
    | Estim2bSetPulsePwmCommand
    | Estim2bPowerZeroCommand
    | Estim2bResetCommand
;

export type EStim2bProtocolMessage = MessageWithResponse<Estim2bCommand, EStim2bStatus>;

export default class EStim2bProtocol implements DeviceProtocol<EStim2bProtocolMessage>
{
    // Commands 'J' (join channels) and 'U' (unlink channels) are documented across the internet,
    // but they don't really exist. The official Commander3 app also doesn't allow joining/unlinking the channels.
    private static readonly commandRequestStatus = '';
    private static readonly commandSetPulseFrequency = 'C';
    private static readonly commandSetPulsePwm = 'D';
    private static readonly commandSetMode = 'M';
    private static readonly commandSetPowerZero = 'K';
    private static readonly commandReset = 'E';
    private static readonly deviceInternalPrecisionFactor = 2;
    // Modes 14-16 (microphone, stereo, tickle) are documented as well, but they can't be selected.
    private static readonly minModeIndex: number = EStim2bMode.pulse;
    private static readonly maxModeIndex: number = EStim2bMode.training;
    private static readonly minPulseValue = 2;
    private static readonly maxPulseValue = 100;
    private static readonly minPowerValue = 0;
    private static readonly maxPowerValue = 99;

    private static readonly isEStim2PowerMode = (value: string): value is EStim2PowerMode => 'H' === value || 'L' === value;

    private static readonly isEStim2bMode = (value: number): value is EStim2bMode =>
        value >= EStim2bProtocol.minModeIndex && value <= EStim2bProtocol.maxModeIndex;

    public encode(message: InferMessage<EStim2bProtocolMessage>): Buffer {
        return Buffer.from(message, 'utf-8');
    }

    public decode(data: Buffer): DecodeResult<EStim2bStatus> {
        return EStim2bProtocol.parseResponse(data.toString('utf-8'));
    }

    public isResponseMatchingMessage(): boolean {
        return true;
    }

    /**
     * Returns the status the current status
     * @returns object
     */
    public createGetStatusCommand(): EStim2bGetStatusCommand {
        return EStim2bProtocol.commandRequestStatus;
    }

    /**
     * Sets the mode (MODE_*)
     * @param mode
     */
    public createSetModeCommand(mode: number): Estim2bModeCommand {
        EStim2bProtocol.assertIntegerInRange('Mode', mode, EStim2bProtocol.minModeIndex, EStim2bProtocol.maxModeIndex);

        return `${EStim2bProtocol.commandSetMode}${mode}`;
    }

    /**
     * Sets the power mode and sets both channel to 0%
     * @param powerMode
     */
    public createSetPowerModeCommand(powerMode: EStim2PowerMode): Estim2bPowerModeCommand {
        return powerMode;
    }

    /**
     * Sets the power for a channel (CHANNEL_*) to the given percentage (0-99)
     * @param channel
     * @param percentage
     */
    public createSetPowerCommand(channel: EStim2Channel, percentage: number): Estim2bChannelCommand {
        EStim2bProtocol.assertIntegerInRange('Percentage', percentage, EStim2bProtocol.minPowerValue, EStim2bProtocol.maxPowerValue);

        return `${channel}${percentage}`;
    }

    public createSetPulsePwmCommand(pulsePwm: number): Estim2bSetPulsePwmCommand {
        EStim2bProtocol.assertIntegerInRange('Pulse PWM', pulsePwm, EStim2bProtocol.minPulseValue, EStim2bProtocol.maxPulseValue);

        return `${EStim2bProtocol.commandSetPulsePwm}${pulsePwm}`;
    }

    public createSetPulseFrequencyCommand(pulseFrequency: number): Estim2bSetPulseFrequencyCommand {
        EStim2bProtocol.assertIntegerInRange('Pulse frequency', pulseFrequency, EStim2bProtocol.minPulseValue, EStim2bProtocol.maxPulseValue);

        return `${EStim2bProtocol.commandSetPulseFrequency}${pulseFrequency}`;
    }

    /**
     * Set channel A/B to 0%
     */
    public createPowerZeroCommand(): Estim2bPowerZeroCommand {
        return EStim2bProtocol.commandSetPowerZero;
    }

    /**
     * Set all channels to defaults (A/B: 0%, C/D: 50, Mode: Pulse)
     */
    public createResetCommand(): Estim2bResetCommand {
        return EStim2bProtocol.commandReset;
    }

    private static assertIntegerInRange(label: string, value: number, min: number, max: number): void {
        if (!Number.isInteger(value) || value < min || value > max) {
            throw new Error(`${label} must be an integer between ${min} and ${max}, but is ${value}`);
        }
    }

    private static parseResponse(response: string): DecodeResult<EStim2bStatus> {
        const parts = response.split(':');
        const expectedDataSegments = 9;

        if (!hasExactLength(parts, expectedDataSegments)) {
            return {
                error: {
                    type: 'invalid_frame',
                    reason: `Expected ${expectedDataSegments} parts, got ${parts.length} (${response})`,
                },
            };
        }

        const batteryLevel = Number.parseInt(parts[0], 10);
        const channelARaw = Number.parseInt(parts[1], 10);
        const channelBRaw = Number.parseInt(parts[2], 10);
        const pulseFrequencyRaw = Number.parseInt(parts[3], 10);
        const pulsePwmRaw = Number.parseInt(parts[4], 10);
        const currentMode = Number.parseInt(parts[5], 10);
        const powerMode = parts[6];
        const channelsJoinedRaw = Number.parseInt(parts[7], 10);

        if (
            Number.isNaN(batteryLevel)
            || Number.isNaN(channelARaw)
            || Number.isNaN(channelBRaw)
            || Number.isNaN(pulseFrequencyRaw)
            || Number.isNaN(pulsePwmRaw)
            || Number.isNaN(currentMode)
            || Number.isNaN(channelsJoinedRaw)
            || ![0, 1].includes(channelsJoinedRaw)
        ) {
            return {
                error: {
                    type: 'invalid_frame',
                    reason: `Expected numeric fields in response (${response})`,
                },
            };
        }

        if (!this.isEStim2PowerMode(powerMode)) {
            return {
                error: {
                    type: 'invalid_frame',
                    reason: `Expected power mode to be 'H' or 'L', got '${powerMode}' (${response})`,
                },
            };
        }

        if (!this.isEStim2bMode(currentMode)) {
            return {
                error: {
                    type: 'invalid_frame',
                    reason: `Expected mode between ${EStim2bProtocol.minModeIndex} and ${EStim2bProtocol.maxModeIndex}, got '${currentMode}' (${response})`,
                },
            };
        }

        return {
            message: {
                batteryLevel: batteryLevel,
                channelALevel: channelARaw / EStim2bProtocol.deviceInternalPrecisionFactor,
                channelBLevel: channelBRaw / EStim2bProtocol.deviceInternalPrecisionFactor,
                pulseFrequency: pulseFrequencyRaw / EStim2bProtocol.deviceInternalPrecisionFactor,
                pulsePwm: pulsePwmRaw / EStim2bProtocol.deviceInternalPrecisionFactor,
                currentMode: currentMode,
                powerMode: powerMode,
                channelsJoined: channelsJoinedRaw === 1,
                firmwareVersion: parts[8],
            },
        };
    }
};
