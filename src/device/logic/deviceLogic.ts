import type { EventEmitter } from 'events';
import type { Static, TObject, TReadonly, TSchema } from '@sinclair/typebox';
import type { JsonObject } from '../../types.js';

/** Attribute values of a device, keyed by attribute name. */
export type DeviceAttributeValues = Record<string, unknown>;

/** Keys of the writable attributes; of all schemas if `S` is a union, e.g. one per mode. */
type WritableKey<S extends TObject> = S extends TObject<infer P>
    ? { [K in keyof P]-?: P[K] extends TReadonly<TSchema> ? never : K }[keyof P]
    : never;

/** The value a client can send for attribute `K`; objects may be sent partially. */
type UpdateValue<S extends TObject, K extends PropertyKey> = S extends { properties: Record<K, infer A extends TSchema> }
    ? (A extends TObject ? Partial<Static<A>> : Static<A>)
    : never;

/** One handler per writable attribute, run in object order. */
export type UpdateHandlers<S extends TObject> = {
    [K in WritableKey<S>]: (value: UpdateValue<S, K>) => Promise<void>;
};

/**
 * A handler whose value type isn't known here. `never` instead of `unknown`, as `unknown` would mean it takes any value:
 * this way it can only be called with a value that was checked for it (see `Device.isValueFor`).
 */
type AnyUpdateHandler = (value: never) => Promise<void>;

/**
 * Maps the types of the notifications a logic sends to their data.
 *
 * TODO Describe them by a schema, like the attributes: clients could see which notifications a device sends and what's in them.
 */
export type DeviceNotifications = JsonObject;
type NoDeviceNotifications = Record<never, never>;

export type DeviceNotification<TNotifications extends DeviceNotifications> =
    { [K in keyof TNotifications & string]: { type: K, data: TNotifications[K] } }[keyof TNotifications & string];

/** The attribute schema of the device's current state and the values matching it. */
export type DeviceLogicState<S extends TObject = TObject> = { schema: S, values: Static<S> };

/** Facts about the device, e.g. reported during `probe`. */
type DeviceLogicInfo = {
    deviceModel?: string;
    fwVersion?: string | number;
    protocolVersion?: number;
};

/** What a logic tells the core device without being asked. */
type DeviceLogicEventMap<TNotifications extends DeviceNotifications = NoDeviceNotifications> = {
    /** The state changed without a call of the device, e.g. the hardware sent a message. The device takes it with `getState`. */
    change: [];
    /** The device failed (`reason`) or recovered (`undefined`). */
    failure: [reason: string | undefined];
    notification: [notification: DeviceNotification<TNotifications>];
    /** The device went away by itself, e.g. it reboots. The device closes once the running call is done. */
    disconnect: [];
};

export type DeviceLogicEventEmitter<TNotifications extends DeviceNotifications = NoDeviceNotifications> =
    EventEmitter<DeviceLogicEventMap<TNotifications>>;

/**
 * Talks to one device and owns the values and schema of its attributes. The core device calls it one call at a time and takes its
 * state after each handler and poll.
 */
export type DeviceLogic<S extends TObject = TObject, TNotifications extends DeviceNotifications = NoDeviceNotifications> = {
    /** Identifies the protocol, e.g. `zc95`. */
    readonly type: string;
    readonly info: DeviceLogicInfo;
    /** Only needed by logics telling the device something without being asked, see `DeviceLogicEventMap`. */
    readonly events?: DeviceLogicEventEmitter<TNotifications>;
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
export type AnyDeviceLogic = Omit<DeviceLogic<TObject, DeviceNotifications>, 'updateHandlers'> & {
    updateHandlers: () => Record<string, AnyUpdateHandler>;
};
