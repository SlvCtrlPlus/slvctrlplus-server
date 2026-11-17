import type { DeviceDataApplyError, DeviceDataUpdate, DeviceInfo } from '../../device.js';
import type { Estim2bCommand, EStim2bStatus } from './estim2bProtocol.js';
import type EStim2bProtocol from './estim2bProtocol.js';
import { Exclude, Expose } from 'class-transformer';
import type DeviceBidirectionalTransport from '../../transport/deviceBidirectionalTransport.js';
import PeripheralDevice from '../../peripheralDevice.js';
import { getErrorFromDecodeResult } from '../deviceProtocol.js';
import type EventEmitter from 'events';
import type Logger from '../../../logging/Logger.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';
import { estim2bAttributesSchema, getPulseConfigForMode } from './estim2bAttributesSchema.js';
import type { EStim2bAttributesSchema, EStim2bAttributeValues, EStim2bBatteryStatus, PulseConfig } from './estim2bAttributesSchema.js';

@Exclude()
export default class EStim2bDevice extends PeripheralDevice<EStim2bProtocol, EStim2bAttributesSchema>
{
    private static readonly REFRESH_INTERVAL_MS = 175;
    private static readonly TRANSPORT_TIMEOUT_MS = 250;
    private static readonly BATTERY_LEVEL_MAINS_THRESHOLD = 720;
    private static readonly BATTERY_LEVEL_FULL_THRESHOLD = 550;
    private static readonly BATTERY_LEVEL_MEDIUM_THRESHOLD = 525;
    private static readonly BATTERY_LEVEL_LOW_THRESHOLD = 500;

    @Expose()
    // eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
    private readonly fwVersion: string;

    public constructor(
        deviceInfo: DeviceInfo,
        fwVersion: string,
        protocol: EStim2bProtocol,
        transport: DeviceBidirectionalTransport,
        attributesSchema: EStim2bAttributesSchema,
        attributes: EStim2bAttributeValues,
        validatorFactory: JsonSchemaValidatorFactory,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        super(deviceInfo, protocol, transport, attributesSchema, attributes, validatorFactory, {}, eventEmitter, logger);

        this.fwVersion = fwVersion;
    }

    /** Builds the attribute values matching `estim2bAttributesSchema(pulseConfig)` from a device status. */
    public static attributesFromStatus(status: EStim2bStatus, pulseConfig: PulseConfig): EStim2bAttributeValues {
        const attributes = {
            mode: status.currentMode,
            channelALevel: Math.round(status.channelALevel),
            channelBLevel: Math.round(status.channelBLevel),
            channelsJoined: status.channelsJoined,
            highPowerMode: status.powerMode === 'H',
            batteryStatus: EStim2bDevice.humanReadableBatteryLevel(status.batteryLevel),
        };

        if (pulseConfig.pulsePwmLabel === undefined) {
            return { ...attributes, pulseFrequency: Math.round(status.pulseFrequency) };
        }

        return { ...attributes, pulseFrequency: Math.round(status.pulseFrequency), pulsePwm: Math.round(status.pulsePwm) };
    }

    public static humanReadableBatteryLevel(adc: number): EStim2bBatteryStatus {
        if (adc > EStim2bDevice.BATTERY_LEVEL_MAINS_THRESHOLD) return 'mains';
        if (adc > EStim2bDevice.BATTERY_LEVEL_FULL_THRESHOLD) return 'full';
        if (adc > EStim2bDevice.BATTERY_LEVEL_MEDIUM_THRESHOLD) return 'medium';
        if (adc > EStim2bDevice.BATTERY_LEVEL_LOW_THRESHOLD) return 'low';
        return 'critical';
    }

    public override get getRefreshInterval(): number {
        return EStim2bDevice.REFRESH_INTERVAL_MS;
    }

    // eslint-disable-next-line complexity
    protected override async applyDeviceData(update: DeviceDataUpdate<EStim2bAttributesSchema>): Promise<DeviceDataApplyError[]> {
        const errors: DeviceDataApplyError[] = [];

        if ('mode' in update && update.mode !== undefined) {
            try {
                const result = await this.sendCommand(this.protocol.createSetModeCommand(update.mode));
                this.applyStatus(result);
            } catch (e: unknown) {
                errors.push({ path: '/mode', message: e instanceof Error ? e.message : String(e) });
            }
        }

        if ('channelALevel' in update && update.channelALevel !== undefined) {
            try {
                const result = await this.sendCommand(this.protocol.createSetPowerCommand('A', update.channelALevel));
                this.applyStatus(result);
            } catch (e: unknown) {
                errors.push({ path: '/channelALevel', message: e instanceof Error ? e.message : String(e) });
            }
        }

        if ('channelBLevel' in update && update.channelBLevel !== undefined) {
            try {
                const result = await this.sendCommand(this.protocol.createSetPowerCommand('B', update.channelBLevel));
                this.applyStatus(result);
            } catch (e: unknown) {
                errors.push({ path: '/channelBLevel', message: e instanceof Error ? e.message : String(e) });
            }
        }

        if ('pulseFrequency' in update && update.pulseFrequency !== undefined) {
            try {
                const result = await this.sendCommand(this.protocol.createSetPulseFrequencyCommand(update.pulseFrequency));
                this.applyStatus(result);
            } catch (e: unknown) {
                errors.push({ path: '/pulseFrequency', message: e instanceof Error ? e.message : String(e) });
            }
        }

        if ('pulsePwm' in update && update.pulsePwm !== undefined) {
            try {
                const result = await this.sendCommand(this.protocol.createSetPulsePwmCommand(update.pulsePwm));
                this.applyStatus(result);
            } catch (e: unknown) {
                errors.push({ path: '/pulsePwm', message: e instanceof Error ? e.message : String(e) });
            }
        }

        if ('highPowerMode' in update && update.highPowerMode !== undefined) {
            try {
                const result = await this.sendCommand(this.protocol.createSetPowerModeCommand(update.highPowerMode ? 'H' : 'L'));
                this.applyStatus(result);
            } catch (e: unknown) {
                errors.push({ path: '/highPowerMode', message: e instanceof Error ? e.message : String(e) });
            }
        }

        return errors;
    }

    protected override async doRefresh(): Promise<void> {
        const status = await this.sendCommand(this.protocol.createGetStatusCommand());
        this.applyStatus(status);
    }

    /** Replaces the attribute values with the given status, rebuilding the schema if the mode changed. */
    private applyStatus(status: EStim2bStatus): void {
        const pulseConfig = getPulseConfigForMode(status.currentMode);

        if (status.currentMode !== this.data.mode) {
            this.updateAttributesSchema(estim2bAttributesSchema(pulseConfig));
        }

        this.data = EStim2bDevice.attributesFromStatus(status, pulseConfig);
    }

    private async sendCommand(command: Estim2bCommand): Promise<EStim2bStatus>
    {
        const encodedMessage = this.protocol.encode(command);
        const response = await this.transport.sendAndAwaitReceive(encodedMessage, EStim2bDevice.TRANSPORT_TIMEOUT_MS);
        const decodedResponse = this.protocol.decode(response);

        if ('error' in decodedResponse) {
            throw getErrorFromDecodeResult(decodedResponse.error, response);
        }

        return decodedResponse.message;
    }
}
