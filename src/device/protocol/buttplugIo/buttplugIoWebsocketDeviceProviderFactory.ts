import type DeviceProviderFactory from '../../provider/deviceProviderFactory.js';
import type Logger from '../../../logging/Logger.js';
import type DeviceFactory from '../../deviceFactory.js';
import type KnownDeviceRegistry from '../../knownDeviceRegistry.js';
import ButtplugIoWebsocketDeviceProvider from './buttplugIoWebsocketDeviceProvider.js';
import type DeviceManager from '../../deviceManager.js';

type ButtplugIoWebsocketDeviceProviderConfig = {
    address: string;
    autoScan: boolean;
    useDeviceNameAsId: boolean;
};

export default class ButtplugIoWebsocketDeviceProviderFactory implements DeviceProviderFactory<ButtplugIoWebsocketDeviceProvider>
{
    private readonly deviceManager: DeviceManager;

    private readonly deviceFactory: DeviceFactory;

    private readonly knownDeviceRegistry: KnownDeviceRegistry;

    private readonly logger: Logger;

    public constructor(
        deviceManager: DeviceManager,
        deviceFactory: DeviceFactory,
        knownDeviceRegistry: KnownDeviceRegistry,
        logger: Logger,
    ) {
        this.deviceManager = deviceManager;
        this.deviceFactory = deviceFactory;
        this.knownDeviceRegistry = knownDeviceRegistry;
        this.logger = logger;
    }

    public create(config: ButtplugIoWebsocketDeviceProviderConfig): ButtplugIoWebsocketDeviceProvider
    {
        return new ButtplugIoWebsocketDeviceProvider(
            this.deviceManager,
            this.deviceFactory,
            this.knownDeviceRegistry,
            config.address,
            config.autoScan,
            config.useDeviceNameAsId,
            this.logger,
        );
    }
}
