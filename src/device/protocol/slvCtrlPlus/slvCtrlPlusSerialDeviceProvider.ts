import { ReadlineParser, ReadyParser } from 'serialport';
import type { SerialPortStream } from '@serialport/stream';
import type { PortInfo } from '@serialport/bindings-interface';
import type DeviceFactory from '../../deviceFactory.js';
import type KnownDeviceRegistry from '../../knownDeviceRegistry.js';
import { DeviceId } from '../../deviceId.js';
import SlvCtrlPlusDeviceLogic from './slvCtrlPlusDeviceLogic.js';
import type Device from '../../device.js';
import SynchronousSerialPort from '../../../serial/synchronousSerialPort.js';
import type SerialDeviceTransportFactory from '../../transport/serialDeviceTransportFactory.js';
import type Logger from '../../../logging/Logger.js';
import type { SerialDeviceProviderPortOpenOptions } from '../../provider/serialDeviceProvider.js';
import SerialDeviceProvider from '../../provider/serialDeviceProvider.js';
import type SerialPortFactory from '../../../factory/serialPortFactory.js';
import SlvCtrlProtocol from './slvCtrlProtocol.js';
import type DeviceManager from '../../deviceManager.js';
import type { SerialDeviceDetectionInfo } from '../../transport/serialPortObserver.js';
import type SerialPortObserver from '../../transport/serialPortObserver.js';

export default class SlvCtrlPlusSerialDeviceProvider extends SerialDeviceProvider
{
    public static readonly providerName = 'slvCtrlPlusSerial';

    private static readonly SERIAL_READY_BYTE = 0x07;
    private static readonly SERIAL_READY_BYTE_TIMEOUT_MS = 3000;

    private static readonly arduinoVendorId = '2341';

    private readonly deviceFactory: DeviceFactory;

    private readonly knownDeviceRegistry: KnownDeviceRegistry;

    private readonly deviceTransportFactory: SerialDeviceTransportFactory;

    public constructor(
        deviceManager: DeviceManager,
        serialPortFactory: SerialPortFactory,
        serialPortObserver: SerialPortObserver,
        deviceFactory: DeviceFactory,
        knownDeviceRegistry: KnownDeviceRegistry,
        deviceTransportFactory: SerialDeviceTransportFactory,
        logger: Logger,
    ) {
        super(deviceManager, serialPortFactory, serialPortObserver, logger.child({ name: SlvCtrlPlusSerialDeviceProvider.name }));
        this.deviceFactory = deviceFactory;
        this.knownDeviceRegistry = knownDeviceRegistry;
        this.deviceTransportFactory = deviceTransportFactory;
    }

    protected async connectSerialDevice(deviceDetectionInfo: SerialDeviceDetectionInfo, port: SerialPortStream): Promise<Device>
    {
        const parser = port.pipe(new ReadlineParser({ delimiter: SlvCtrlProtocol.EOF }));
        const syncPort = new SynchronousSerialPort(deviceDetectionInfo.portInfo, parser, port, this.logger);
        const transport = this.deviceTransportFactory.create(syncPort, undefined, Buffer.from(SlvCtrlProtocol.EOF));

        const logic = new SlvCtrlPlusDeviceLogic(transport, this.logger);

        if (!await logic.probe()) {
            throw new Error('Not a SlvCtrl+ device');
        }

        const { deviceModel } = logic.info;
        const provider = SlvCtrlPlusSerialDeviceProvider.providerName;
        // known by its model, not by the type of the logic
        const knownDevice = this.knownDeviceRegistry.resolve(DeviceId.fromDetectionId(deviceDetectionInfo.detectionId), deviceModel, provider);
        const device = this.deviceFactory.create(knownDevice, provider, logic, transport);

        this.knownDeviceRegistry.persist(knownDevice);

        this.logger.info(`Module detected: ${deviceModel} (${deviceDetectionInfo.portInfo.serialNumber})`);

        return device;
    }

    protected override getSerialDeviceProviderPortOpenOptions(): SerialDeviceProviderPortOpenOptions {
        return { baudRate: 9600 };
    }

    protected override async preparePort(port: SerialPortStream, portInfo: PortInfo): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            if (portInfo.vendorId !== SlvCtrlPlusSerialDeviceProvider.arduinoVendorId) {
                // It's NOT an Arduino
                resolve();
                return;
            }

            const readyParser = port.pipe(new ReadyParser({
                delimiter: [SlvCtrlPlusSerialDeviceProvider.SERIAL_READY_BYTE],
            }));

            // Let's timeout if we don't receive the ready bytes for a few seconds
            const timeout = setTimeout(() => {
                port.unpipe(readyParser);
                readyParser.destroy();
                reject(new Error(`Timed out while waiting for ready bytes`));
            }, SlvCtrlPlusSerialDeviceProvider.SERIAL_READY_BYTE_TIMEOUT_MS);

            readyParser.once('ready', () => {
                clearTimeout(timeout);
                port.unpipe(readyParser);
                readyParser.destroy();
                resolve();
            });
        });
    }
}
