import type Device from '../device.js';
import type { DeviceUpdate, DeviceUpdateResult } from '../device.js';

type DeviceUpdaterInterface = {
    update: (device: Device, data: DeviceUpdate) => Promise<DeviceUpdateResult>;
};

export default DeviceUpdaterInterface;
