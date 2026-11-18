import { Type } from '@sinclair/typebox';
import type { Static, TBoolean, TInteger, TObject, TReadonly } from '@sinclair/typebox';
import type { ActuatorType, SensorType } from 'buttplug';
import { rangeProperty, boolProperty, intProperty, readOnlyProperty } from '../../attribute/attributeSchema.js';

/** `Unknown` exists for both actuators and sensors; it's typed as a (writable) actuator key. */
export type ButtplugIoActuatorKey = `${ActuatorType}-${number}`;

export type ButtplugIoSensorKey = `${Exclude<SensorType, SensorType.Unknown>}-${number}`;

type ButtplugIoAttributeProperties = Record<ButtplugIoActuatorKey, TInteger | TBoolean> & Record<ButtplugIoSensorKey, TReadonly<TInteger>>;

export type ButtplugIoAttributesSchema = TObject<ButtplugIoAttributeProperties>;

export type ButtplugIoAttributeValues = Static<ButtplugIoAttributesSchema>;

export type ButtplugIoActuatorDescriptor = {
    key: ButtplugIoActuatorKey;
    label: string;
    kind: 'range';
    min: number;
    max: number;
} | {
    key: ButtplugIoActuatorKey;
    label: string;
    kind: 'bool';
};

export type ButtplugIoSensorDescriptor = {
    key: `${SensorType}-${number}`;
    label: string;
    kind: 'rangeInt';
    min: number;
    max: number;
} | {
    key: `${SensorType}-${number}`;
    label: string;
    kind: 'int';
};

export type ButtplugIoDescriptor = ButtplugIoActuatorDescriptor | ButtplugIoSensorDescriptor;

const buttplugIoAttributesSchema = (descriptors: ButtplugIoDescriptor[]): ButtplugIoAttributesSchema => {
    const properties: ButtplugIoAttributeProperties = {};

    for (const desc of descriptors) {
        switch (desc.kind) {
            case 'range':
                properties[desc.key] = rangeProperty(intProperty({
                    label: desc.label,
                    writeOnly: true,
                    default: 0,
                }), {
                    min: desc.min,
                    max: desc.max,
                    incrementStep: 1,
                });
                break;
            case 'bool':
                properties[desc.key] = boolProperty({
                    label: desc.label,
                    writeOnly: true,
                    default: false,
                });
                break;
            case 'rangeInt':
                properties[desc.key] = readOnlyProperty(rangeProperty(intProperty({
                    label: desc.label,
                    default: 0,
                }), {
                    min: desc.min,
                    max: desc.max,
                    incrementStep: 1,
                }));
                break;
            case 'int':
                properties[desc.key] = readOnlyProperty(intProperty({
                    label: desc.label,
                    default: 0,
                }));
                break;
        }
    }

    return Type.Object(properties, { additionalProperties: false });
};

export default buttplugIoAttributesSchema;
