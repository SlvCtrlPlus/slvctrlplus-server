import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import type { Characteristic, Peripheral, PeripheralState } from '@stoprocent/noble';
import BleUartDeviceTransport from '../../../../src/device/transport/bleDeviceTransport.js';
import type Logger from '../../../../src/logging/Logger.js';

const RX_UUID = 'rx';
const TX_UUID = 'tx';

describe('BleUartDeviceTransport', () => {
    let peripheral: ReturnType<typeof mock<Peripheral>>;
    let tx: ReturnType<typeof mock<Characteristic>>;
    let logger: ReturnType<typeof mock<Logger>>;
    let peripheralState: PeripheralState;
    let peripheralAddress: string;
    let peripheralHandlers: Map<string, () => void>;

    async function createTransport(): Promise<BleUartDeviceTransport> {
        return BleUartDeviceTransport.create(peripheral, RX_UUID, TX_UUID, logger);
    }

    /** Lets the async peripheral event handlers finish. */
    async function flushHandlers(): Promise<void> {
        await vi.advanceTimersByTimeAsync(0);
    }

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

        peripheral = mock<Peripheral>();
        tx = mock<Characteristic>();
        const rx = mock<Characteristic>();
        logger = mock<Logger>();
        peripheralState = 'connected';
        peripheralAddress = 'c4:4f:33:12:ab:cd';
        peripheralHandlers = new Map();

        Object.defineProperty(peripheral, 'id', { get: () => 'peripheral-1', configurable: true });
        Object.defineProperty(peripheral, 'rssi', { get: () => -50, configurable: true });
        Object.defineProperty(peripheral, 'address', { get: () => peripheralAddress, configurable: true });
        Object.defineProperty(peripheral, 'state', { get: () => peripheralState, configurable: true });
        Object.defineProperty(rx, 'uuid', { get: () => RX_UUID, configurable: true });
        Object.defineProperty(tx, 'uuid', { get: () => TX_UUID, configurable: true });

        peripheral.on.mockImplementation((event, listener) => {
            peripheralHandlers.set(event, () => Reflect.apply(listener, undefined, []));

            return peripheral;
        });
        peripheral.discoverSomeServicesAndCharacteristicsAsync.mockResolvedValue({ services: [], characteristics: [rx, tx] });
        peripheral.disconnectAsync.mockResolvedValue(undefined);
        peripheral.connectAsync.mockResolvedValue(undefined);
        peripheral.updateRssiAsync.mockResolvedValue(-60);
        tx.subscribeAsync.mockResolvedValue(undefined);
        tx.unsubscribeAsync.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe('info', () => {
        it('has the address and signal strength of the peripheral', async () => {
            const transport = await createTransport();

            expect(transport.getInfo()).toStrictEqual({ type: 'ble', address: 'c4:4f:33:12:ab:cd', rssi: -50 });
        });

        it.each(['', 'unknown'])('leaves out the address when noble does not know it (%j, e.g. on macOS)', async (address) => {
            peripheralAddress = address;
            const transport = await createTransport();

            expect(transport.getInfo()).toStrictEqual({ type: 'ble', rssi: -50 });
        });
    });

    describe('signal strength', () => {
        it('requests the signal strength every 5 seconds and reports the changed info', async () => {
            const transport = await createTransport();
            const onInfoChange = vi.fn();
            transport.onInfoChange(onInfoChange);

            await vi.advanceTimersByTimeAsync(5000);

            expect(peripheral.updateRssiAsync).toHaveBeenCalledOnce();
            expect(onInfoChange).toHaveBeenCalledOnce();
            expect(transport.getInfo()).toHaveProperty('rssi', -60);
        });

        it('skips the request when the peripheral is disconnected', async () => {
            await createTransport();
            peripheralState = 'disconnected';

            await vi.advanceTimersByTimeAsync(5000);

            expect(peripheral.updateRssiAsync).not.toHaveBeenCalled();
        });

        it('logs a warning and reports nothing when the request fails', async () => {
            peripheral.updateRssiAsync.mockRejectedValue(new Error('BLE stack error'));
            const transport = await createTransport();
            const onInfoChange = vi.fn();
            transport.onInfoChange(onInfoChange);

            await vi.advanceTimersByTimeAsync(5000);

            expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('BLE stack error'));
            expect(onInfoChange).not.toHaveBeenCalled();
        });

        it('stops requesting when closed', async () => {
            const transport = await createTransport();

            await transport.close();
            await vi.advanceTimersByTimeAsync(15000);

            expect(peripheral.updateRssiAsync).not.toHaveBeenCalled();
        });
    });

    describe('reconnect', () => {
        it('reconnects when the peripheral disconnects', async () => {
            await createTransport();
            peripheralState = 'disconnected';

            peripheralHandlers.get('disconnect')!();
            await flushHandlers();

            expect(peripheral.connectAsync).toHaveBeenCalledOnce();
        });

        it('closes when reconnecting fails', async () => {
            const transport = await createTransport();
            const onClose = vi.fn();
            transport.onClose(onClose);
            peripheralState = 'disconnected';
            peripheral.connectAsync.mockRejectedValue(new Error('out of range'));

            peripheralHandlers.get('disconnect')!();
            await flushHandlers();

            expect(onClose).toHaveBeenCalledOnce();
            expect(transport.isOpen()).toBe(false);
        });

        it('closes when the peripheral is gone, although it never answers', async () => {
            const transport = await createTransport();
            const onClose = vi.fn();
            transport.onClose(onClose);
            tx.unsubscribeAsync.mockReturnValue(new Promise(() => {}));
            peripheral.connectAsync.mockImplementation(async () => {
                peripheralState = 'connecting';

                return new Promise(() => {});
            });
            peripheralState = 'disconnected';

            peripheralHandlers.get('disconnect')!();
            await vi.advanceTimersByTimeAsync(3000);

            expect(peripheral.cancelConnect).toHaveBeenCalledOnce();
            expect(onClose).toHaveBeenCalledOnce();
        });

        it('does not reconnect after it was closed', async () => {
            const transport = await createTransport();
            const disconnectHandler = peripheralHandlers.get('disconnect')!;

            await transport.close();
            peripheralState = 'disconnected';
            disconnectHandler();
            await flushHandlers();

            expect(peripheral.connectAsync).not.toHaveBeenCalled();
        });
    });

    describe('close', () => {
        it('unsubscribes before disconnecting the peripheral', async () => {
            const transport = await createTransport();
            const calls: string[] = [];
            tx.unsubscribeAsync.mockImplementation(async () => { calls.push('unsubscribe'); });
            peripheral.disconnectAsync.mockImplementation(async () => { calls.push('disconnect'); });

            await transport.close();

            expect(calls).toStrictEqual(['unsubscribe', 'disconnect']);
        });

        it('closes also when unsubscribing is never answered', async () => {
            const transport = await createTransport();
            const onClose = vi.fn();
            transport.onClose(onClose);
            tx.unsubscribeAsync.mockReturnValue(new Promise(() => {}));

            void transport.close();
            await vi.advanceTimersByTimeAsync(750);

            expect(peripheral.disconnectAsync).toHaveBeenCalledOnce();
            expect(onClose).toHaveBeenCalledOnce();
        });

        it('cancels connecting when the peripheral is connecting', async () => {
            const transport = await createTransport();
            peripheralState = 'connecting';

            await transport.close();

            expect(peripheral.cancelConnect).toHaveBeenCalledOnce();
            expect(peripheral.disconnectAsync).not.toHaveBeenCalled();
        });

        it('does not disconnect when the peripheral is disconnected', async () => {
            const transport = await createTransport();
            peripheralState = 'disconnected';

            await transport.close();

            expect(peripheral.disconnectAsync).not.toHaveBeenCalled();
            expect(peripheral.cancelConnect).not.toHaveBeenCalled();
        });

        it('removes its peripheral listeners', async () => {
            const transport = await createTransport();

            await transport.close();

            for (const [event, listener] of peripheral.on.mock.calls) {
                expect(peripheral.off).toHaveBeenCalledWith(event, listener);
            }
        });

        it('logs an error and still closes when disconnecting fails', async () => {
            const transport = await createTransport();
            const onClose = vi.fn();
            transport.onClose(onClose);
            peripheral.disconnectAsync.mockRejectedValue(new Error('disconnect failed'));

            await transport.close();

            expect(logger.error).toHaveBeenCalled();
            expect(onClose).toHaveBeenCalledOnce();
        });

        it('ignores a BLE manager that was cleaned up already', async () => {
            const transport = await createTransport();
            peripheral.disconnectAsync.mockRejectedValue(new Error('BLEManager has already been cleaned up'));

            await transport.close();

            expect(logger.error).not.toHaveBeenCalled();
        });

        it('closes only once', async () => {
            const transport = await createTransport();
            const onClose = vi.fn();
            transport.onClose(onClose);

            await Promise.all([transport.close(), transport.close()]);

            expect(peripheral.disconnectAsync).toHaveBeenCalledOnce();
            expect(onClose).toHaveBeenCalledOnce();
        });
    });
});
