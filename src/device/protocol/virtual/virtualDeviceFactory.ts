import type KnownDevice from '../../../settings/knownDevice.js';
import type Device from '../../device.js';

type VirtualDeviceFactory = {
    create: (knownDevice: KnownDevice, provider: string) => Promise<Device>;
};

export default VirtualDeviceFactory;
