import type { SerialPortStream } from '@serialport/stream';
import type Logger from '../../../logging/Logger.js';
import type { SerialDeviceProviderPortOpenOptions } from '../../provider/serialDeviceProvider.js';
import SerialDeviceProvider from '../../provider/serialDeviceProvider.js';
import type DeviceFactory from '../../deviceFactory.js';
import type KnownDeviceRegistry from '../../knownDeviceRegistry.js';
import { DeviceId } from '../../deviceId.js';
import Zc95DeviceLogic from './zc95DeviceLogic.js';
import type Device from '../../device.js';
import type SerialPortFactory from '../../../factory/serialPortFactory.js';
import type EventEmitterFactory from '../../../factory/eventEmitterFactory.js';
import { FrameParser } from '../../../serial/frameParser.js';
import SynchronousSerialPort from '../../../serial/synchronousSerialPort.js';
import Zc95Protocol from './zc95Protocol.js';
import MessageResponseHandler from '../messageResponseHandler.js';
import Zc95MessageFactory from './zc95MessageFactory.js';
import type SerialDeviceTransportFactory from '../../transport/serialDeviceTransportFactory.js';
import type DeviceManager from '../../deviceManager.js';
import type { SerialDeviceDetectionInfo } from '../../transport/serialPortObserver.js';
import type SerialPortObserver from '../../transport/serialPortObserver.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';

export default class Zc95SerialDeviceProvider extends SerialDeviceProvider
{
    public static readonly providerName = 'zc95Serial';

    private static readonly EOT_SETTLE_DELAY_MS = 250;

    private readonly transportFactory: SerialDeviceTransportFactory;

    private readonly deviceFactory: DeviceFactory;

    private readonly knownDeviceRegistry: KnownDeviceRegistry;

    private readonly jsonSchemaValidatorFactory: JsonSchemaValidatorFactory;

    private readonly eventEmitterFactory: EventEmitterFactory;

    public constructor(
        deviceManager: DeviceManager,
        serialPortFactory: SerialPortFactory,
        serialPortObserver: SerialPortObserver,
        transportFactory: SerialDeviceTransportFactory,
        deviceFactory: DeviceFactory,
        knownDeviceRegistry: KnownDeviceRegistry,
        jsonSchemaValidatorFactory: JsonSchemaValidatorFactory,
        eventEmitterFactory: EventEmitterFactory,
        logger: Logger,
    ) {
        super(deviceManager, serialPortFactory, serialPortObserver, logger.child({ name: Zc95SerialDeviceProvider.name }));

        this.transportFactory = transportFactory;
        this.deviceFactory = deviceFactory;
        this.knownDeviceRegistry = knownDeviceRegistry;
        this.jsonSchemaValidatorFactory = jsonSchemaValidatorFactory;
        this.eventEmitterFactory = eventEmitterFactory;
    }

    protected async connectSerialDevice(deviceDetectionInfo: SerialDeviceDetectionInfo, port: SerialPortStream): Promise<Device> {
        const serialLogger = this.logger.child({ name: Zc95DeviceLogic.name });

        const parser = port.pipe(new FrameParser({ stx: Zc95Protocol.STX, etx: Zc95Protocol.ETX }));
        const serialPort = new SynchronousSerialPort(deviceDetectionInfo.portInfo, parser, port, serialLogger);
        const transport = this.transportFactory.create(
            serialPort, Buffer.from([Zc95Protocol.STX]), Buffer.from([Zc95Protocol.ETX]),
        );
        const protocol = new Zc95Protocol(this.jsonSchemaValidatorFactory);
        const messageFactory = new Zc95MessageFactory();

        const messageResponseHandler = MessageResponseHandler.create(
            protocol,
            transport,
            this.logger,
        );

        this.logger.debug(`Reset device connection`);
        await this.reset(port, false);

        const logic = await Zc95DeviceLogic.create(
            protocol, transport, messageFactory, messageResponseHandler, this.eventEmitterFactory.create(), this.logger,
        );

        this.logger.info(`Module detected: ZC95 ${logic.info.fwVersion} (${deviceDetectionInfo.portInfo.serialNumber})`);

        const provider = Zc95SerialDeviceProvider.providerName;
        const { serialNumber } = logic.info;
        const deviceId = serialNumber !== undefined
            ? DeviceId.create(serialNumber)
            : DeviceId.fromDetectionId(deviceDetectionInfo.detectionId);
        const knownDevice = this.knownDeviceRegistry.resolve(deviceId, logic.type, provider);
        const device = this.deviceFactory.create(knownDevice, provider, logic, transport);

        // Only stored if its id is based on the serial number, otherwise it only identifies the serial adapter or port
        if (serialNumber !== undefined) {
            this.knownDeviceRegistry.persist(knownDevice);
        }

        return device;
    }

    protected override getSerialDeviceProviderPortOpenOptions(): SerialDeviceProviderPortOpenOptions {
        return { baudRate: 115200 };
    }

    private async reset(port: SerialPortStream, close = false): Promise<void> {
        return new Promise((resolve, reject) => {
            port.write(Buffer.from([Zc95Protocol.EOT]), (writeErr: Error | null | undefined) => {
                if (null != writeErr) {
                    reject(writeErr);
                    return;
                }

                this.logger.trace('> EOT');

                if (close) {
                    port.close((closeErr: Error | null) => {
                        if (null != closeErr) {
                            reject(closeErr);
                            return;
                        }
                        setTimeout(resolve, Zc95SerialDeviceProvider.EOT_SETTLE_DELAY_MS);
                    });
                } else {
                    setTimeout(resolve, Zc95SerialDeviceProvider.EOT_SETTLE_DELAY_MS);
                }
            });
        });
    }
}
