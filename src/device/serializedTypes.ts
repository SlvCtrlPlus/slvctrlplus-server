import type DeviceState from './deviceState.js';
import type { DeviceId } from './deviceId.js';
import type { JsonObject } from '../types.js';
import type { DeviceInfo } from './logic/deviceLogic.js';
import type { TransportInfo } from './transport/deviceReadableTransport.js';

export type SerializedDevice = {
    /** Identifies the protocol, e.g. `zc95`. */
    type: string;
    /** What the device tells about itself, differs per protocol. */
    info: DeviceInfo;
    connectedSince: Date;
    deviceId: DeviceId;
    deviceName: string;
    provider: string;
    state: DeviceState;
    errorInfo: { reason: string, occurredAt: Date } | undefined;
    lastRefresh: Date | undefined;
    attributes: {
        /** JSON Schema describing the current attributes: shape, validation rules and metadata. */
        schema: JsonObject;
        /** Current values, keyed by attribute name. */
        values: Record<string, unknown>;
    };
    /** The connection, e.g. `{ type: 'ble', rssi: -90 }`; missing for devices without a transport of their own. */
    transport?: TransportInfo;
};
