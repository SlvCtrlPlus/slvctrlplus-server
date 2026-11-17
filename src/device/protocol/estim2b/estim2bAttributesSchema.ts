import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import { intProperty, rangeProperty, choiceProperty, boolProperty, strProperty } from '../../attribute/attributeSchema.js';
import { EStim2bMode } from './estim2bProtocol.js';

const CHANNEL_POWER_MIN = 0;
const CHANNEL_POWER_MAX = 100;
const PULSE_ATTR_MIN = 2;
const PULSE_ATTR_MAX = 100;

const formatMode = (str: string): string => {
    const withSpaces = str.replace(/([a-z])([A-Z])/g, '$1 $2');
    return withSpaces.charAt(0).toUpperCase() + withSpaces.slice(1);
};

const modeChoices = Object.values(EStim2bMode)
    .filter((mode): mode is EStim2bMode => typeof mode === 'number')
    .map(mode => ({ value: mode, label: formatMode(EStim2bMode[mode]) }));

const batteryStatusChoices = [
    { value: 'mains', label: 'Mains' },
    { value: 'full', label: 'Full' },
    { value: 'medium', label: 'Medium' },
    { value: 'low', label: 'Low' },
    { value: 'critical', label: 'Critical' },
] as const;

type PulseConfig = {
    pulseFrequencyLabel: string;
    pulsePwmLabel?: string;
};

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type, @typescript-eslint/explicit-module-boundary-types -- inferred so Static<> carries the value type
export const estim2bAttributesSchema = (pulse?: PulseConfig) => Type.Object({
    mode: choiceProperty(intProperty({ label: 'Mode' }), { choices: modeChoices }),
    channelALevel: rangeProperty(intProperty({ label: 'Channel A' }), { min: CHANNEL_POWER_MIN, max: CHANNEL_POWER_MAX, incrementStep: 1 }),
    channelBLevel: rangeProperty(intProperty({ label: 'Channel B' }), { min: CHANNEL_POWER_MIN, max: CHANNEL_POWER_MAX, incrementStep: 1 }),
    ...(pulse !== undefined
        ? {
            pulseFrequency: rangeProperty(intProperty({ label: pulse.pulseFrequencyLabel }), { min: PULSE_ATTR_MIN, max: PULSE_ATTR_MAX, incrementStep: 1 }),
            ...(pulse.pulsePwmLabel !== undefined
                ? {
                    pulsePwm: rangeProperty(intProperty({ label: pulse.pulsePwmLabel }), { min: PULSE_ATTR_MIN, max: PULSE_ATTR_MAX, incrementStep: 1 }),
                }
                : {}),
        }
        : {}),
    channelsJoined: boolProperty({ label: 'Channels joined', readOnly: true }),
    highPowerMode: boolProperty({ label: 'High power mode' }),
    batteryStatus: choiceProperty(strProperty({ label: 'Battery', readOnly: true }), { choices: batteryStatusChoices }),
});

type EStim2bSchemaValues = Static<ReturnType<typeof estim2bAttributesSchema>>;

/** The pulse attributes only exist in the schema for some modes, see `getPulseConfigForMode`. */
type EStim2bPulseAttribute = 'pulseFrequency' | 'pulsePwm';

export type EStim2bAttributeValues = Omit<EStim2bSchemaValues, EStim2bPulseAttribute>
    & Partial<Pick<EStim2bSchemaValues, EStim2bPulseAttribute>>;

export type EStim2bBatteryStatus = EStim2bAttributeValues['batteryStatus'];

export const getPulseConfigForMode = (mode: EStim2bMode): PulseConfig | undefined => {
    switch (mode) {
        case EStim2bMode.pulse:
            return { pulseFrequencyLabel: 'Pulse Feel', pulsePwmLabel: 'Pulse PWM' };
        case EStim2bMode.bounce:
            return { pulseFrequencyLabel: 'Bounce Rate', pulsePwmLabel: 'Pulse Feel' };
        case EStim2bMode.continuous:
            return { pulseFrequencyLabel: 'Pulse Feel' };
        case EStim2bMode.aSplit:
            return { pulseFrequencyLabel: 'B Pulse Rate', pulsePwmLabel: 'Pulse Feel' };
        case EStim2bMode.bSplit:
            return { pulseFrequencyLabel: 'A Pulse Rate', pulsePwmLabel: 'Pulse Feel' };
        case EStim2bMode.wave:
        case EStim2bMode.waterfall:
            return { pulseFrequencyLabel: 'Flow', pulsePwmLabel: 'Granularity' };
        case EStim2bMode.squeeze:
        case EStim2bMode.milk:
            return { pulseFrequencyLabel: 'Pulse speed', pulsePwmLabel: 'Feel' };
        case EStim2bMode.throb:
        case EStim2bMode.thrust:
            return { pulseFrequencyLabel: 'Range' };
        case EStim2bMode.random:
            return { pulseFrequencyLabel: 'Range', pulsePwmLabel: 'Pulse Feel' };
        case EStim2bMode.step:
            return { pulseFrequencyLabel: 'Step Size', pulsePwmLabel: 'Pulse Feel' };
        case EStim2bMode.training:
            return { pulseFrequencyLabel: 'Jump Size', pulsePwmLabel: 'Pulse Feel' };
        default:
            return undefined;
    }
};
