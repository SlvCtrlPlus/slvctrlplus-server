import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { Peripheral } from '@stoprocent/noble';
import EventEmitter from 'events';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import AiroticDevice from '../../../../../src/device/protocol/airotic/airoticDevice.js';
import AiroticProtocol from '../../../../../src/device/protocol/airotic/airoticProtocol.js';
import MessageResponseHandler from '../../../../../src/device/protocol/messageResponseHandler.js';
import Logger from '../../../../../src/logging/Logger.js';
import BleUartDeviceTransport from '../../../../../src/device/transport/bleDeviceTransport.js';
import { DeviceEvent } from '../../../../../src/device/device.js';
import DeviceState from '../../../../../src/device/deviceState.js';
import airoticAttributesSchema, { RGB_COLOR_PATTERN } from '../../../../../src/device/protocol/airotic/airoticAttributesSchema.js';
import type { AiroticAttributeValues } from '../../../../../src/device/protocol/airotic/airoticAttributesSchema.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

vi.mock('../../../../../src/util/async.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../../src/util/async.js')>();
    return { ...actual, sleep: vi.fn().mockResolvedValue(undefined) };
});

/** Lets the device's queue run the operations enqueued so far. */
async function flushQueue(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setImmediate(resolve));
    }
}

describe('AiroticDevice', () => {
    let mockPeripheral: ReturnType<typeof mock<Peripheral>>;
    let mockTransport: ReturnType<typeof mock<BleUartDeviceTransport>>;
    let mockHandler: ReturnType<typeof mock<MessageResponseHandler<AiroticProtocol>>>;
    let mockLogger: ReturnType<typeof mock<Logger>>;

    function createAttributes(): AiroticAttributeValues {
        return {
            restColor: '0,0,255',
            breathInColor: '255,0,128',
        };
    }

    function createDevice(): AiroticDevice {
        return new AiroticDevice(
            {
                deviceId: DeviceId.create('airotic-device'),
                deviceName: 'Airotic',
                provider: 'airotic-provider',
                connectedSince: new Date(),
                controllable: true,
            },
            mockPeripheral,
            mockTransport,
            mockHandler,
            airoticAttributesSchema(),
            createAttributes(),
            createValidatorFactory(),
            {},
            new EventEmitter(),
            mockLogger,
        );
    }

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });

        mockPeripheral = mock<Peripheral>();
        mockTransport = mock<BleUartDeviceTransport>();
        mockHandler = mock<MessageResponseHandler<AiroticProtocol>>();
        mockLogger = mock<Logger>();
        mockLogger.child.mockReturnValue(mockLogger);

        Object.defineProperty(mockPeripheral, 'rssi', { get: () => -70, configurable: true });
        Object.defineProperty(mockPeripheral, 'state', { get: () => 'connected', configurable: true });

        mockPeripheral.disconnectAsync.mockResolvedValue(undefined);
        mockTransport.close.mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe('updateDeviceData restColor', () => {
        it('sends selectRestColor message followed by setColor message', async () => {
            const device = createDevice();

            await device.updateDeviceData({ restColor: '255,0,128' });

            expect(mockHandler.send).toHaveBeenCalledTimes(2);
            expect(mockHandler.send).toHaveBeenNthCalledWith(1, AiroticProtocol.createSelectRestColorMessage());
            expect(mockHandler.send).toHaveBeenNthCalledWith(2, AiroticProtocol.createSetColorMessage(255, 0, 128));
        });

        it('persists the value in device data', async () => {
            const device = createDevice();

            await device.updateDeviceData({ restColor: '10,20,30' });

            expect(device.getDeviceData().restColor).toStrictEqual('10,20,30');
        });
    });

    describe('updateDeviceData breathInColor', () => {
        it('sends selectBreathInColor message followed by setColor message', async () => {
            const device = createDevice();

            await device.updateDeviceData({ breathInColor: '0,100,200' });

            expect(mockHandler.send).toHaveBeenCalledTimes(2);
            expect(mockHandler.send).toHaveBeenNthCalledWith(1, AiroticProtocol.createSelectBreathInColorMessage());
            expect(mockHandler.send).toHaveBeenNthCalledWith(2, AiroticProtocol.createSetColorMessage(0, 100, 200));
        });

        it('persists the value in device data', async () => {
            const device = createDevice();

            await device.updateDeviceData({ breathInColor: '5,10,15' });

            expect(device.getDeviceData().breathInColor).toStrictEqual('5,10,15');
        });
    });

    describe('updateDeviceData resetColors', () => {
        it('sends resetColors message when value is true', async () => {
            const device = createDevice();

            await device.updateDeviceData({ resetColors: true });

            expect(mockHandler.send).toHaveBeenCalledExactlyOnceWith(AiroticProtocol.createResetColorsMessage());
        });

        it('does not send any message when value is false', async () => {
            const device = createDevice();

            await device.updateDeviceData({ resetColors: false });

            expect(mockHandler.send).not.toHaveBeenCalled();
        });
    });

    describe('updateDeviceData reboot', () => {
        it('sends reboot message and closes device when value is true', async () => {
            const device = createDevice();
            const closeSpy = vi.spyOn(device, 'close');

            await device.updateDeviceData({ reboot: true });

            expect(mockHandler.send).toHaveBeenCalledExactlyOnceWith(AiroticProtocol.createRebootMessage());
            expect(closeSpy).toHaveBeenCalled();
        });

        it('closes the device after the reboot update is done', async () => {
            const device = createDevice();
            const events: string[] = [];
            device.on(DeviceEvent.deviceRefreshed, () => events.push('refreshed'));
            device.on(DeviceEvent.deviceDisconnected, () => events.push('disconnected'));

            await device.updateDeviceData({ reboot: true });

            expect(device.getState).toBe(DeviceState.closed);
            expect(mockTransport.close).toHaveBeenCalledOnce();
            expect(events).toStrictEqual(['refreshed', 'disconnected']);
        });

        it('does not send any message when value is false', async () => {
            const device = createDevice();

            await device.updateDeviceData({ reboot: false });

            expect(mockHandler.send).not.toHaveBeenCalled();
        });

        it('does not close the device when value is false', async () => {
            const device = createDevice();

            await device.updateDeviceData({ reboot: false });

            expect(device.getState).not.toBe(DeviceState.closed);
            expect(mockTransport.close).not.toHaveBeenCalled();
        });
    });

    describe('color parsing', () => {
        it('reports an error when color has wrong number of components', async () => {
            const device = createDevice();

            const result = await device.updateDeviceData({ restColor: '255,0' });

            expect(result.errors).toStrictEqual([{ path: '/restColor', reason: 'invalid', message: `must match pattern "${RGB_COLOR_PATTERN}"` }]);
            expect(result.deviceData.restColor).toBe('0,0,255');
            expect(mockHandler.send).not.toHaveBeenCalled();
        });

        it('reports an error when color has too many components', async () => {
            const device = createDevice();

            const result = await device.updateDeviceData({ restColor: '255,0,0,0' });

            expect(result.errors).toStrictEqual([{ path: '/restColor', reason: 'invalid', message: `must match pattern "${RGB_COLOR_PATTERN}"` }]);
            expect(result.deviceData.restColor).toBe('0,0,255');
            expect(mockHandler.send).not.toHaveBeenCalled();
        });

        it('reports an error when color channel value is above 255', async () => {
            const device = createDevice();

            const result = await device.updateDeviceData({ restColor: '255,0,300' });

            expect(result.errors).toStrictEqual([{ path: '/restColor', reason: 'invalid', message: `must match pattern "${RGB_COLOR_PATTERN}"` }]);
            expect(result.deviceData.restColor).toBe('0,0,255');
            expect(mockHandler.send).not.toHaveBeenCalled();
        });

        it('reports an error when color channel value is negative', async () => {
            const device = createDevice();

            const result = await device.updateDeviceData({ restColor: '255,-1,0' });

            expect(result.errors).toStrictEqual([{ path: '/restColor', reason: 'invalid', message: `must match pattern "${RGB_COLOR_PATTERN}"` }]);
            expect(result.deviceData.restColor).toBe('0,0,255');
            expect(mockHandler.send).not.toHaveBeenCalled();
        });

        it('reports an error when color channel value is not a number', async () => {
            const device = createDevice();

            const result = await device.updateDeviceData({ restColor: '255,abc,0' });

            expect(result.errors).toStrictEqual([{ path: '/restColor', reason: 'invalid', message: `must match pattern "${RGB_COLOR_PATTERN}"` }]);
            expect(result.deviceData.restColor).toBe('0,0,255');
            expect(mockHandler.send).not.toHaveBeenCalled();
        });

        it('correctly parses boundary values 0 and 255', async () => {
            const device = createDevice();

            await device.updateDeviceData({ breathInColor: '0,255,0' });

            expect(device.getDeviceData().breathInColor).toStrictEqual('0,255,0');
            expect(mockHandler.send).toHaveBeenNthCalledWith(2, AiroticProtocol.createSetColorMessage(0, 255, 0));
        });
    });

    describe('constructor / transport wiring', () => {
        it('registers an onReceive callback on the transport', () => {
            createDevice();

            expect(mockTransport.onReceive).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
        });
    });

    describe('onReceiveTransportData', () => {
        let onReceiveCb: ((data: Buffer) => void) | undefined;
        let device: AiroticDevice;

        beforeEach(() => {
            mockTransport.onReceive.mockImplementation((cb) => { onReceiveCb = cb; });
            device = createDevice();
        });

        it('emits deviceNotification with colorType breathInColor on *B', () => {
            const listener = vi.fn();
            device.on(DeviceEvent.deviceNotification, listener);

            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            expect(listener).toHaveBeenCalledExactlyOnceWith(device, {
                type: 'colorChange',
                data: { colorType: 'breathInColor' },
            });
        });

        it('emits deviceNotification with colorType restColor on *R', () => {
            const listener = vi.fn();
            device.on(DeviceEvent.deviceNotification, listener);

            onReceiveCb!(Buffer.from('*R', 'utf-8'));

            expect(listener).toHaveBeenCalledExactlyOnceWith(device, {
                type: 'colorChange',
                data: { colorType: 'restColor' },
            });
        });

        it('does not emit deviceNotification for unknown data', () => {
            const listener = vi.fn();
            device.on(DeviceEvent.deviceNotification, listener);

            onReceiveCb!(Buffer.from('UNKNOWN', 'utf-8'));

            expect(listener).not.toHaveBeenCalled();
        });

        it('*B triggers recordBreath but *R does not', async () => {
            const refreshListener = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, refreshListener);

            // *R — no breath recorded, no refresh
            onReceiveCb!(Buffer.from('*R', 'utf-8'));
            await flushQueue();
            expect(refreshListener).not.toHaveBeenCalled();

            // *B — breath recorded → deviceRefreshed emitted
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            await flushQueue();
            expect(refreshListener).toHaveBeenCalledOnce();
        });
    });

    describe('breath recording and BPM (trend) calculation', () => {
        let onReceiveCb: ((data: Buffer) => void) | undefined;
        let device: AiroticDevice;

        const sendBreaths = (intervals: number[]): void => {
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            for (const gap of intervals) {
                vi.advanceTimersByTime(gap);
                onReceiveCb!(Buffer.from('*B', 'utf-8'));
            }
        };

        beforeEach(() => {
            mockTransport.onReceive.mockImplementation((cb) => { onReceiveCb = cb; });
            device = createDevice();
        });

        it('leaves no breath timeout behind when a breath arrives while closing', async () => {
            mockTransport.close.mockImplementation(async () => {
                onReceiveCb!(Buffer.from('*B', 'utf-8'));
            });

            await device.close();

            expect(vi.getTimerCount()).toBe(0);
        });

        it('breathsPerMin stays undefined with only one breath', async () => {
            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBeUndefined();
        });

        it('computes correct BPM from two breaths 6 seconds apart', async () => {
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(6_000);
            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            // 1 interval of 6s → 60/6 = 10 breaths/min
            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBe(10);
        });

        it('computes correct BPM from three breaths equally spaced', async () => {
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(4_000);
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(4_000);
            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            // 2 intervals totalling 8s, 2 gaps → 60*2/8 = 15 breaths/min
            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBe(15);
        });

        it('evicts timestamps older than the 60s window before calculating BPM', async () => {
            // Breath recorded 61s ago (outside window)
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(61_000);

            // Two breaths inside the window, 3s apart
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(3_000);
            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            // Only the two in-window breaths count: 1 interval of 3s → 20 bpm
            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBe(20);
        });

        it('emits deviceRefreshed on each breath', async () => {
            const listener = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, listener);

            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(1_000);
            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            await flushQueue();
            expect(listener).toHaveBeenCalledTimes(2);
        });

        it('resets breathsPerMin and bpmTrend to undefined after 20s without a breath', async () => {
            // Establish a BPM reading first
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(3_000);
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBeDefined();

            // Let the timeout expire
            vi.advanceTimersByTime(20_000);

            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBeUndefined();
            await flushQueue();
            expect(device.getDeviceData().bpmTrend).toBeUndefined();
        });

        it('clears timestamps after timeout fires', async () => {
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(20_000);

            await flushQueue();
            expect(device['breathTimestamps']).toHaveLength(0);
        });

        it('emits deviceRefreshed when timeout fires', async () => {
            // no RSSI updates, they emit refresh events as well
            mockPeripheral.updateRssiAsync.mockRejectedValue(new Error('no RSSI'));
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            await flushQueue();

            const listener = vi.fn();
            device.on(DeviceEvent.deviceRefreshed, listener);

            vi.advanceTimersByTime(20_000);

            await flushQueue();
            expect(listener).toHaveBeenCalledOnce();
        });

        it('a second breath before timeout resets the timer', async () => {
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            vi.advanceTimersByTime(15_000);

            // Second breath resets the 20s countdown
            onReceiveCb!(Buffer.from('*B', 'utf-8'));

            // 15s later the original timer would have fired — data must still be present
            vi.advanceTimersByTime(15_000);
            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBeDefined();

            // Now 20s after the second breath, the new timer fires
            vi.advanceTimersByTime(5_000);
            await flushQueue();
            expect(device.getDeviceData().breathsPerMin).toBeUndefined();
        });

        it('returns undefined when fewer than 7 timestamps are recorded', async () => {
            // 6 breaths = 5 intervals, need 7 timestamps (6 intervals)
            sendBreaths([1000, 1000, 1000, 1000, 1000]);
            await flushQueue();
            expect(device.getDeviceData().bpmTrend).toBeUndefined();
        });

        it('returns stable when recent intervals are within the 10% threshold', async () => {
            // 7 equal intervals → no change
            sendBreaths([2000, 2000, 2000, 2000, 2000, 2000]);
            await flushQueue();
            expect(device.getDeviceData().bpmTrend).toBe('stable');
        });

        it('returns up when recent intervals are more than 10% shorter (breathing faster)', async () => {
            // First 3 intervals slow (4000ms), last 3 fast (1000ms)
            sendBreaths([4000, 4000, 4000, 1000, 1000, 1000]);
            await flushQueue();
            expect(device.getDeviceData().bpmTrend).toBe('up');
        });

        it('returns down when recent intervals are more than 10% longer (breathing slower)', async () => {
            // First 3 intervals fast (1000ms), last 3 slow (4000ms)
            sendBreaths([1000, 1000, 1000, 4000, 4000, 4000]);
            await flushQueue();
            expect(device.getDeviceData().bpmTrend).toBe('down');
        });
    });

    describe('doClose', () => {
        it('clears the breath timeout handle when one is active', async () => {
            let onReceiveCb: ((data: Buffer) => void) | undefined;
            mockTransport.onReceive.mockImplementation((cb) => { onReceiveCb = cb; });
            const device = createDevice();

            // Start the timeout by recording a breath
            onReceiveCb!(Buffer.from('*B', 'utf-8'));
            expect(device['breathTimeoutHandle']).not.toBeNull();

            await device.close();

            expect(device['breathTimeoutHandle']).toBeNull();
        });

        it('does not throw when breathTimeoutHandle is null on close', async () => {
            const device = createDevice();

            // No breaths recorded — handle stays null
            expect(device['breathTimeoutHandle']).toBeNull();

            await expect(device.close()).resolves.not.toThrow();
        });

        it('calls transport.close() when device closes', async () => {
            const device = createDevice();

            await device.close();

            expect(mockTransport.close).toHaveBeenCalledOnce();
        });

        it('calls super.doClose() before transport.close()', async () => {
            const callOrder: string[] = [];
            mockPeripheral.disconnectAsync.mockImplementation(async () => { callOrder.push('peripheral'); });
            mockTransport.close.mockImplementation(async () => { callOrder.push('transport'); });

            const device = createDevice();
            await device.close();

            expect(callOrder).toStrictEqual(['peripheral', 'transport']);
        });
    });

    describe('updateDeviceData reboot - close timing', () => {
        it('calls sleep(100) between sending the reboot message and closing', async () => {
            const { sleep } = await import('../../../../../src/util/async.js');
            const device = createDevice();

            await device.updateDeviceData({ reboot: true });

            expect(sleep).toHaveBeenCalledWith(100);
        });
    });
});
