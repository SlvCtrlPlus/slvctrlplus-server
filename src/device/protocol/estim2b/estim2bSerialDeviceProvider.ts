import { ReadlineParser } from 'serialport';
import type { SerialPortStream } from '@serialport/stream';
import type Logger from '../../../logging/Logger.js';
import type { SerialDeviceProviderPortOpenOptions } from '../../provider/serialDeviceProvider.js';
import SerialDeviceProvider from '../../provider/serialDeviceProvider.js';
import EStim2bProtocol from './estim2bProtocol.js';
import ProtocolClient from '../protocolClient.js';
import type DeviceFactory from '../../deviceFactory.js';
import type KnownDeviceRegistry from '../../knownDeviceRegistry.js';
import { DeviceId } from '../../deviceId.js';
import type SerialPortFactory from '../../../factory/serialPortFactory.js';
import EStim2bDeviceLogic from './estim2bDeviceLogic.js';
import type Device from '../../device.js';
import SynchronousSerialPort from '../../../serial/synchronousSerialPort.js';
import type SerialDeviceTransportFactory from '../../transport/serialDeviceTransportFactory.js';
import type DeviceManager from '../../deviceManager.js';
import type { SerialDeviceDetectionInfo } from '../../transport/serialPortObserver.js';
import type SerialPortObserver from '../../transport/serialPortObserver.js';

export default class EStim2bSerialDeviceProvider extends SerialDeviceProvider
{
    public static readonly providerName = 'estim2bSerial';

    private readonly transportFactory: SerialDeviceTransportFactory;

    private readonly deviceFactory: DeviceFactory;

    private readonly knownDeviceRegistry: KnownDeviceRegistry;

    public constructor(
        deviceManager: DeviceManager,
        serialPortFactory: SerialPortFactory,
        serialPortObserver: SerialPortObserver,
        transportFactory: SerialDeviceTransportFactory,
        deviceFactory: DeviceFactory,
        knownDeviceRegistry: KnownDeviceRegistry,
        logger: Logger,
    ) {
        super(deviceManager, serialPortFactory, serialPortObserver, logger.child({ name: EStim2bSerialDeviceProvider.name }));

        this.transportFactory = transportFactory;
        this.deviceFactory = deviceFactory;
        this.knownDeviceRegistry = knownDeviceRegistry;
    }

    protected async connectSerialDevice(deviceDetectionInfo: SerialDeviceDetectionInfo, port: SerialPortStream): Promise<Device> {
        const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
        const syncPort = new SynchronousSerialPort(deviceDetectionInfo.portInfo, parser, port, this.logger);
        const transport = this.transportFactory.create(syncPort, undefined, Buffer.from('\r'));
        const protocol = new EStim2bProtocol();
        const logic = await EStim2bDeviceLogic.create(protocol, new ProtocolClient(protocol, transport));

        this.logger.info(`Module detected: E-Stim Systems 2B ${logic.info.fwVersion} (${deviceDetectionInfo.portInfo.serialNumber})`);

        const provider = EStim2bSerialDeviceProvider.providerName;
        // not persisted: the device has no serial number, its id only identifies the serial adapter or port
        const knownDevice = this.knownDeviceRegistry.resolve(DeviceId.fromDetectionId(deviceDetectionInfo.detectionId), logic.type, provider);

        return this.deviceFactory.create(knownDevice, provider, logic, transport);
    }

    protected override getSerialDeviceProviderPortOpenOptions(): SerialDeviceProviderPortOpenOptions {
        return { baudRate: 9600 };
    }
}
