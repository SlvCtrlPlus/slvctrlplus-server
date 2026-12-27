import type DeviceState from './deviceState.js';
import type { DeviceId } from './deviceId.js';
import type { JsonObject } from '../types.js';
import type { TransportInfo } from './transport/deviceReadableTransport.js';

type SerializedDeviceBase = {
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

type SerializedSlvCtrlPlusDevice = SerializedDeviceBase & {
    type: 'slvCtrlPlus';
    deviceModel: string;
    fwVersion: number;
    protocolVersion: number;
};

type SerializedButtplugIoDevice = SerializedDeviceBase & {
    type: 'buttplugIo';
    deviceModel: string;
};

type SerializedVirtualDevice = SerializedDeviceBase & {
    type: 'virtual';
    deviceModel: string;
    fwVersion: string;
};

type SerializedZc95Device = SerializedDeviceBase & {
    type: 'zc95';
    fwVersion: string;
};

type SerializedEStim2bDevice = SerializedDeviceBase & {
    type: 'estim2b';
    fwVersion: string;
};

export type SerializedDevice =
    | SerializedSlvCtrlPlusDevice
    | SerializedButtplugIoDevice
    | SerializedVirtualDevice
    | SerializedZc95Device
    | SerializedEStim2bDevice;
