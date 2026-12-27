import type DeviceRepositoryInterface from './deviceRepositoryInterface.js';
import type DeviceManager from '../device/deviceManager.js';
import type Device from '../device/device.js';
import type { DeviceId } from '../device/deviceId.js';

export default class ConnectedDeviceRepository implements DeviceRepositoryInterface
{
    private readonly deviceManager: DeviceManager;

    public constructor(deviceManager: DeviceManager) {
        this.deviceManager = deviceManager;
    }

    public getAll(): Device[]
    {
        return this.deviceManager.getConnectedDevices();
    }

    public getById(uuid: DeviceId): Device | null {
        return this.deviceManager.getConnectedDevice(uuid);
    }
}
