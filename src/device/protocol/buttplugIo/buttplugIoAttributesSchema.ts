import type { Static, TBoolean, TInteger, TObject, TReadonly } from '@sinclair/typebox';
import type { ActuatorType, SensorType } from 'buttplug';

/** `Unknown` exists for both actuators and sensors; it's typed as a (writable) actuator key. */
export type ButtplugIoActuatorKey = `${ActuatorType}-${number}`;

/** Key of any sensor a device can report, also of an `Unknown` one. */
export type ButtplugIoSensorKey = `${SensorType}-${number}`;

/** Without `Unknown`, whose key is typed as an actuator key. */
type ButtplugIoKnownSensorKey = `${Exclude<SensorType, SensorType.Unknown>}-${number}`;

export type ButtplugIoAttributeProperties =
    & Record<ButtplugIoActuatorKey, TInteger | TBoolean>
    & Record<ButtplugIoKnownSensorKey, TReadonly<TInteger>>;

/** Built from the actuators and sensors the device has, see `ButtplugIoDeviceLogic`. */
export type ButtplugIoAttributesSchema = TObject<ButtplugIoAttributeProperties>;

export type ButtplugIoAttributeValues = Static<ButtplugIoAttributesSchema>;
