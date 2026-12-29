/** Describes a connection, e.g. `{ type: 'ble', address: 'c4:4f:33:12:ab:cd', rssi: -90 }`. */
export type TransportInfo = { type: string } & Record<string, string | number>;

type DeviceReadableTransport = {
    /**
     * When data is received
     * @param dataProcessor
     */
    onReceive: (dataProcessor: (data: Buffer) => void) => void;

    /**
     * Called when the transport is closed (for example when a serial device is unplugged)
     * @param callback
     */
    onClose: (callback: () => void | Promise<void>) => void;

    /**
     * Returns whether the transport is currently open/active or not
     */
    isOpen: () => boolean;

    /**
     * Closes the transport
     */
    close: () => Promise<void>;

    /**
     * Returns a deterministic and unique device identifier (for example hardware serial number)
     */
    getDeviceIdentifier: () => string;

    /** Serialized with the device as `transport`. */
    getInfo: () => TransportInfo;

    /** Called when the info changed, e.g. a new signal strength. Get the current one with `getInfo`. */
    onInfoChange?: (callback: () => void) => void;
};

export default DeviceReadableTransport;
