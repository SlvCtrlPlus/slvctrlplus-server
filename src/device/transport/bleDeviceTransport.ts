import type { Characteristic, Peripheral } from '@stoprocent/noble';
import type DeviceBidirectionalTransport from './deviceBidirectionalTransport.js';
import type { TransportInfo } from './deviceReadableTransport.js';
import { asyncHandler, promiseWithTimeout } from '../../util/async.js';
import type Logger from '../../logging/Logger.js';
import { logError } from '../../util/error.js';
import { normalizeError } from '../../util/typeUtils.js';

export default class BleUartDeviceTransport implements DeviceBidirectionalTransport
{
    private static readonly RSSI_UPDATE_INTERVAL_MS = 5000;
    private static readonly RECONNECT_TIMEOUT_MS = 3000;
    private static readonly COMMAND_TIMEOUT_MS = 750;

    private readonly peripheral: Peripheral;
    private rx?: Characteristic;
    private tx?: Characteristic;

    private readonly uartRxCharacteristicUuid: string;
    private readonly uartTxCharacteristicUuid: string;

    private readonly logger: Logger;

    private isConnected = false;
    private isSubscribing = false;
    private rssi: number;
    private rssiInterval?: NodeJS.Timeout;
    private closePromise?: Promise<void>;

    private readonly onCloseSubscribers: (() => void | Promise<void>)[] = [];
    private readonly onReceiveSubscribers: ((data: Buffer) => void)[] = [];
    private readonly onConnectedSubscribers: (() => void)[] = [];
    private readonly onInfoChangeSubscribers: (() => void)[] = [];

    private readonly connectHandler: (err: Error) => void;
    private readonly disconnectHandler: () => void;

    private constructor(peripheral: Peripheral, uartRxCharacteristicUuid: string, uartTxCharacteristicUuid: string, logger: Logger) {
        this.peripheral = peripheral;
        this.logger = logger;
        this.rssi = peripheral.rssi;
        this.uartRxCharacteristicUuid = uartRxCharacteristicUuid;
        this.uartTxCharacteristicUuid = uartTxCharacteristicUuid;

        this.connectHandler = asyncHandler(async (err: unknown) => {
            if (undefined !== err && null !== err) {
                return;
            }
            await this.subscribe();
        }, (e: unknown) => logError(this.logger, `Error subscribing to peripheral ${peripheral.id} after it connected`, e));

        this.disconnectHandler = asyncHandler(async () => {
            this.isConnected = false;
            await this.reconnect();
        }, (e: unknown) => logError(this.logger, `Error reconnecting to peripheral ${peripheral.id}`, e));

        this.peripheral.on('connect', this.connectHandler);
        this.peripheral.on('disconnect', this.disconnectHandler);
    }

    public static async create(
        peripheral: Peripheral,
        uartRxCharacteristicUuid: string,
        uartTxCharacteristicUuid: string,
        logger: Logger,
    ): Promise<BleUartDeviceTransport> {
        const transport = new this(peripheral, uartRxCharacteristicUuid, uartTxCharacteristicUuid, logger);
        await transport.subscribe();
        return transport;
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/require-await
    public async sendAndAwaitReceive(data: Buffer, timeout?: number): Promise<Buffer> {
        throw new Error('Method not implemented.');
    }

    public async send(data: Buffer): Promise<void> {
        if (!this.isConnected || !this.rx) {
            throw new Error('Transport not connected');
        }
        await this.rx.writeAsync(data, false);
    }

    public onReceive(dataProcessor: (data: Buffer) => void): void {
        this.onReceiveSubscribers.push(dataProcessor);
        this.tx?.on('data', dataProcessor);
    }

    public onClose(callback: () => void | Promise<void>): void {
        this.onCloseSubscribers.push(callback);
    }

    public onConnected(callback: () => void): void {
        this.onConnectedSubscribers.push(callback);
    }

    /** Called with the signal strength of the peripheral, which is requested every few seconds. */
    public onInfoChange(callback: () => void): void {
        this.onInfoChangeSubscribers.push(callback);
    }

    /** The MAC address isn't known on macOS, where noble only has an id assigned by the system. */
    public getInfo(): TransportInfo {
        const { address } = this.peripheral;
        const hasAddress = address !== '' && address !== 'unknown';

        return hasAddress ? { type: 'ble', address, rssi: this.rssi } : { type: 'ble', rssi: this.rssi };
    }

    public isOpen(): boolean {
        return this.isConnected;
    }

    /** Unsubscribes from and disconnects the peripheral. Closing again returns the first close. */
    public async close(): Promise<void> {
        this.closePromise ??= this.doClose();

        return this.closePromise;
    }

    public getDeviceIdentifier(): string {
        return this.peripheral.id;
    }

    private async doClose(): Promise<void> {
        clearInterval(this.rssiInterval);
        this.peripheral.off('connect', this.connectHandler);
        this.peripheral.off('disconnect', this.disconnectHandler);

        for (const subscriber of this.onReceiveSubscribers) {
            this.tx?.removeListener('data', subscriber);
        }

        // a peripheral that is gone never answers
        if (this.tx && this.peripheral.state === 'connected') {
            try {
                await promiseWithTimeout(this.tx.unsubscribeAsync(), BleUartDeviceTransport.COMMAND_TIMEOUT_MS);
            } catch {
                // BLE manager may already be torn down on shutdown — ignore
            }
        }

        await this.disconnect();

        this.isConnected = false;

        for (const callback of this.onCloseSubscribers) {
            await callback();
        }
    }

    /** Starts once, when the peripheral is connected the first time. */
    private startRssiUpdates(): void {
        if (undefined !== this.closePromise) {
            return;
        }

        this.rssiInterval ??= setInterval(asyncHandler(
            async () => this.updateRssi(),
            (e: unknown) => logError(this.logger, `Error during RSSI update for peripheral ${this.peripheral.id}`, e),
        ), BleUartDeviceTransport.RSSI_UPDATE_INTERVAL_MS);
    }

    private async updateRssi(): Promise<void> {
        if (undefined !== this.closePromise || this.peripheral.state === 'disconnected') {
            return;
        }

        try {
            this.rssi = await promiseWithTimeout(
                this.peripheral.updateRssiAsync(),
                BleUartDeviceTransport.COMMAND_TIMEOUT_MS,
                `Timed out (>750ms) while updating RSSI for peripheral ${this.peripheral.id}`,
            );
            this.logger.trace(`Received RSSI update for peripheral ${this.peripheral.id}: ${this.rssi}`);
        } catch (e: unknown) {
            this.logger.warn(`Error updating RSSI for peripheral ${this.peripheral.id}: ${normalizeError(e).message}`);

            return;
        }

        for (const callback of this.onInfoChangeSubscribers) {
            callback();
        }
    }

    /** Tries to reconnect once after the peripheral disconnected; closes the transport if that fails. */
    private async reconnect(): Promise<void> {
        if (undefined !== this.closePromise) {
            return;
        }

        this.logger.info(`BLE peripheral ${this.peripheral.id} disconnected, trying to reconnect`);

        if (this.peripheral.state === 'connected') {
            this.logger.warn(`BLE peripheral ${this.peripheral.id} is not in disconnected state, current state: ${this.peripheral.state}`);

            return;
        }

        try {
            await promiseWithTimeout(
                this.peripheral.connectAsync(),
                BleUartDeviceTransport.RECONNECT_TIMEOUT_MS,
                `Timed out (>3s) while reconnecting to peripheral ${this.peripheral.id}`,
            );
            this.logger.info(`BLE peripheral ${this.peripheral.id} reconnected successfully`);
        } catch (e: unknown) {
            this.logger.warn(`Error reconnecting to peripheral ${this.peripheral.id}: ${normalizeError(e).message}`);
            await this.close();
        }
    }

    private async disconnect(): Promise<void> {
        if (this.peripheral.state === 'connecting') {
            this.peripheral.cancelConnect();

            return;
        }

        if (this.peripheral.state !== 'connected') {
            return;
        }

        try {
            await promiseWithTimeout(
                this.peripheral.disconnectAsync(),
                BleUartDeviceTransport.COMMAND_TIMEOUT_MS,
                `Timed out (>750ms) while disconnecting from peripheral ${this.peripheral.id}`,
            );
        } catch (e: unknown) {
            if (e instanceof Error && e.message.includes('BLEManager has already been cleaned up')) {
                return;
            }

            logError(this.logger, `Error disconnecting peripheral ${this.peripheral.id}`, e);
        }
    }

    private async subscribe(): Promise<void> {
        if (this.isSubscribing || this.isConnected) {
            return;
        }

        this.isSubscribing = true;
        let weSelfConnected = false;

        try {
            if (this.peripheral.state === 'disconnected') {
                weSelfConnected = true;
                await this.peripheral.connectAsync();
            } else if (this.peripheral.state !== 'connected') {
                throw new Error(`Peripheral in unexpected state: ${this.peripheral.state}`);
            }

            const { characteristics } = await this.peripheral.discoverSomeServicesAndCharacteristicsAsync(
                [/* AiroticDeviceProvider.UART_SERVICE_UUID */],
                [this.uartRxCharacteristicUuid, this.uartTxCharacteristicUuid],
            );

            const rx = characteristics.find(c => c.uuid === this.uartRxCharacteristicUuid);
            const tx = characteristics.find(c => c.uuid === this.uartTxCharacteristicUuid);

            if (!rx || !tx) {
                throw new Error('Missing UART RX/TX characteristics on device.');
            }

            this.rx = rx;

            for (const subscriber of this.onReceiveSubscribers) {
                this.tx?.removeListener('data', subscriber);
            }

            this.tx = tx;

            await this.tx.subscribeAsync();

            for (const subscriber of this.onReceiveSubscribers) {
                this.tx.on('data', subscriber);
            }

            this.isConnected = true;
            this.startRssiUpdates();

            for (const callback of this.onConnectedSubscribers) {
                callback();
            }
        } catch (e) {
            // If we didn't initiate connection ourselves but subscribe() still failed,
            // force disconnect so the disconnect handler can restart the cycle via the 'disconnect' event.
            if (!weSelfConnected && this.peripheral.state === 'connected') {
                try {
                    await this.peripheral.disconnectAsync();
                } catch {
                    // ignore — reconnect handler will pick this up via the 'disconnect' event
                }
            }

            throw e;
        } finally {
            this.isSubscribing = false;
        }
    }
}
