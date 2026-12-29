import type DeviceManager from '../../deviceManager.js';
import AiroticDeviceLogic from './airoticDeviceLogic.js';
import type Device from '../../device.js';
import type Logger from '../../../logging/Logger.js';
import { promiseWithTimeout } from '../../../util/async.js';
import { logError } from '../../../util/error.js';
import { normalizeError } from '../../../util/typeUtils.js';
import type EventEmitterFactory from '../../../factory/eventEmitterFactory.js';
import type { BleDeviceDetectionInfo } from '../../transport/bleObserver.js';
import type BleObserver from '../../transport/bleObserver.js';
import BleUartDeviceTransport from '../../transport/bleDeviceTransport.js';
import AiroticProtocol from './airoticProtocol.js';
import MessageResponseHandler from '../messageResponseHandler.js';
import BleDeviceProvider from '../../provider/bleDeviceProvider.js';
import type DeviceFactory from '../../deviceFactory.js';
import type KnownDeviceRegistry from '../../knownDeviceRegistry.js';
import { DeviceId } from '../../deviceId.js';

export default class AiroticDeviceProvider extends BleDeviceProvider
{
    public static readonly providerName = 'airotic';

    private static readonly UART_RX_CHAR_UUID = '6e400002b5a3f393e0a9e50e24dcca9e';
    private static readonly UART_TX_CHAR_UUID = '6e400003b5a3f393e0a9e50e24dcca9e';
    private static readonly MESSAGE_ROUNDTRIP_TIMEOUT_MS = 2000;
    private static readonly TRANSPORT_OPEN_CLOSE_TIMEOUT_MS = 5000;

    private readonly deviceFactory: DeviceFactory;

    private readonly knownDeviceRegistry: KnownDeviceRegistry;

    private readonly eventEmitterFactory: EventEmitterFactory;

    public constructor(
        deviceManager: DeviceManager,
        bleObserver: BleObserver,
        deviceFactory: DeviceFactory,
        knownDeviceRegistry: KnownDeviceRegistry,
        eventEmitterFactory: EventEmitterFactory,
        logger: Logger,
    ) {
        super(deviceManager, bleObserver, logger.child({ name: AiroticDeviceProvider.name }));

        this.deviceFactory = deviceFactory;
        this.knownDeviceRegistry = knownDeviceRegistry;
        this.eventEmitterFactory = eventEmitterFactory;
    }

    protected override async connectBleDevice(deviceDetectionInfo: BleDeviceDetectionInfo): Promise<Device> {
        const transport = await promiseWithTimeout(BleUartDeviceTransport.create(
            deviceDetectionInfo.peripheral,
            AiroticDeviceProvider.UART_RX_CHAR_UUID,
            AiroticDeviceProvider.UART_TX_CHAR_UUID,
            this.logger,
        ), AiroticDeviceProvider.TRANSPORT_OPEN_CLOSE_TIMEOUT_MS, `Timed out while creating BLE transport for device ${deviceDetectionInfo.detectionId}`);

        this.logger.debug(`Connected to device: ${deviceDetectionInfo.detectionId}`);

        const protocol = new AiroticProtocol();
        const messageResponseHandler = MessageResponseHandler.create(protocol, transport, this.logger, AiroticDeviceProvider.MESSAGE_ROUNDTRIP_TIMEOUT_MS);

        let logic: AiroticDeviceLogic;

        try {
            logic = await AiroticDeviceLogic.create(
                messageResponseHandler,
                transport,
                deviceDetectionInfo.peripheral.advertisement.manufacturerData,
                this.eventEmitterFactory.create(),
                this.logger,
            );
        } catch (e: unknown) {
            try {
                await promiseWithTimeout(transport.close(), AiroticDeviceProvider.TRANSPORT_OPEN_CLOSE_TIMEOUT_MS, 'Timed out');
            } catch (closeError: unknown) {
                logError(this.logger, `Could not close the connection to bottle ${deviceDetectionInfo.detectionId}`, closeError);
            }

            throw new Error(`Handshake failed for bottle ${deviceDetectionInfo.detectionId}: ${normalizeError(e).message}`, { cause: e });
        }

        const provider = AiroticDeviceProvider.providerName;
        const knownDevice = this.knownDeviceRegistry.resolve(
            DeviceId.fromDetectionId(deviceDetectionInfo.detectionId),
            logic.type,
            provider,
            deviceDetectionInfo.peripheral.advertisement.localName,
        );
        const device = this.deviceFactory.create(knownDevice, provider, logic, transport);

        this.knownDeviceRegistry.persist(knownDevice);

        return device;
    }
}
