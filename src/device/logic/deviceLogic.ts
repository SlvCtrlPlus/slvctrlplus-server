import type { EventEmitter } from 'events';
import type { Static, TObject, TProperties, TReadonly, TSchema } from '@sinclair/typebox';
import type { JsonObject } from '../../types.js';

/** Attribute values of a device, keyed by attribute name. */
export type DeviceAttributeValues = Record<string, unknown>;

/**
 * Attribute schema of a device. At runtime always one object schema (the one of the device's current state);
 * the type may be a union of object schemas (e.g. one per mode).
 */
type DeviceSchema = TObject;

type ReadOnlyKeys<P extends TProperties> = { [K in keyof P]-?: P[K] extends TReadonly<TSchema> ? K : never }[keyof P];

type WritableKeys<P extends TProperties> = Exclude<keyof P, ReadOnlyKeys<P>>;

/**
 * Recursive deep-partial type for attribute updates sent by clients, derived from the attribute schema.
 * Read-only attributes (see `readOnlyProperty`) are excluded.
 * Distributive over a union of object schemas.
 * Non-object schemas map to their static type; only object keys become optional.
 */
export type DeviceUpdate<T extends TSchema> = T extends TObject<infer P>
    ? { [K in WritableKeys<P>]?: DeviceUpdate<P[K]> } & { [K in ReadOnlyKeys<P>]?: never }
    : Static<T>;

type UpdateKeys<U> = U extends unknown ? keyof U : never;

type UpdateValue<U, K extends PropertyKey> = U extends unknown ? (K extends keyof U ? Exclude<U[K], undefined> : never) : never;

/**
 * One handler per writable top-level attribute (across all object schemas of a union).
 * Handlers run in object order, see `Device.updateDeviceData`.
 */
export type UpdateHandlers<S extends DeviceSchema> = UpdateHandlerMap<DeviceUpdate<S>>;

// Method syntax: checks parameters bivariantly, so every logic stays assignable to `AnyDeviceLogic`.
type UpdateHandler<TValue> =
    // eslint-disable-next-line @typescript-eslint/method-signature-style
    { handler(value: TValue): Promise<void> }['handler'];

// Read-only keys are typed `never` in updates and get no handler.
type UpdateHandlerMap<U> = {
    [K in UpdateKeys<U> as [UpdateValue<U, K>] extends [never] ? never : K]-?: UpdateHandler<UpdateValue<U, K>>;
};

export type DeviceNotifications = JsonObject;
type NoDeviceNotifications = Record<never, never>;

export type DeviceNotification<TNotifications extends DeviceNotifications> =
    { [K in keyof TNotifications & string]: { type: K, data: TNotifications[K] } }[keyof TNotifications & string];

/** The attribute schema of the device's current state and the values matching it. */
export type DeviceLogicState<S extends DeviceSchema = TObject> = { schema: S, values: Static<S> };

/** Facts about the device, e.g. reported during `probe`. */
type DeviceLogicInfo = {
    deviceModel?: string;
    fwVersion?: string | number;
    protocolVersion?: number;
};

/** What a logic tells the core device without being asked. */
export type DeviceLogicEventMap<TNotifications extends DeviceNotifications = NoDeviceNotifications> = {
    /** The state changed without a call of the device, e.g. the hardware sent a message. The device takes it with `getState`. */
    change: [];
    /** The device failed (`reason`) or recovered (`undefined`). */
    failure: [reason: string | undefined];
    notification: [notification: DeviceNotification<TNotifications>];
    /** The device went away by itself, e.g. it reboots. The device closes once the running call is done. */
    disconnect: [];
};

/**
 * Talks to one device and owns the values and schema of its attributes. The core device calls it one call at a time and takes its
 * state after each handler and poll.
 */
export type DeviceLogic<S extends DeviceSchema = TObject, TNotifications extends DeviceNotifications = NoDeviceNotifications> = {
    /** Identifies the protocol, e.g. `zc95`. */
    readonly type: string;
    readonly info: DeviceLogicInfo;
    /** Only needed by logics telling the device something without being asked, see `DeviceLogicEventMap`. */
    readonly events?: EventEmitter<DeviceLogicEventMap<TNotifications>>;
    /** How often the device calls `poll` (if there is one) and takes the state afterwards, in ms. */
    readonly pollInterval?: number;
    /** Checks it's the expected device (handshake). Called once, before the device exists. */
    probe: () => Promise<boolean>;
    getState: () => DeviceLogicState<S>;
    /**
     * One handler per writable attribute, run in this order when an update has several of them. A handler sends
     * the value to the device and throws if it couldn't be applied.
     */
    updateHandlers: () => UpdateHandlers<S>;
    poll?: () => Promise<void>;
    close: () => Promise<void>;
};

/** Any logic, as the core device takes it. */
export type AnyDeviceLogic = DeviceLogic<TObject, DeviceNotifications>;
