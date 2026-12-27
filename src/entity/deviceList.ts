import { Exclude } from 'class-transformer';
import type Device from '../device/device.js';
import List from './list.js';

@Exclude()
export default class DeviceList extends List<Device>
{
    protected readonly declare items: Device[];
}
