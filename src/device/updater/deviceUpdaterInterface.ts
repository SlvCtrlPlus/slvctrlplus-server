import type { AnyDevice, AnyDeviceUpdate, DeviceUpdateResult } from '../device.js';

type DeviceUpdaterInterface = {
    update: (device: AnyDevice, data: AnyDeviceUpdate) => Promise<DeviceUpdateResult>;
};

export default DeviceUpdaterInterface;
