import type Device from '../device/device.js';
import type { DeviceId } from '../device/deviceId.js';

type DeviceRepositoryInterface = {
    getAll: () => Device[];

    getById: (uuid: DeviceId) => Device | null;
};

export default DeviceRepositoryInterface;
