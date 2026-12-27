import type Device from '../device.js';
import type { AnyDeviceUpdate, DeviceUpdateResult } from '../device.js';

type DeviceUpdaterInterface = {
    update: (device: Device, data: AnyDeviceUpdate) => Promise<DeviceUpdateResult>;
};

export default DeviceUpdaterInterface;
