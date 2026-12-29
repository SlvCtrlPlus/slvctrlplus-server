/** The device is closing or closed, so it doesn't take any more updates or refreshes. */
export default class DeviceClosedError extends Error {
    public override readonly name = 'DeviceClosedError';
}
