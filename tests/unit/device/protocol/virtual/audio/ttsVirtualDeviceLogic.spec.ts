import { describe, it, expect, vi, beforeEach } from 'vitest';
import say from 'say';
import TtsVirtualDeviceLogic from '../../../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceLogic.js';
import type Device from '../../../../../../src/device/device.js';
import { createLogger, createVirtualDevice } from '../createVirtualDevice.js';

vi.mock('say', () => ({ default: { speak: vi.fn(), stop: vi.fn() } }));

describe('TtsVirtualDeviceLogic', () => {
    async function createDevice(): Promise<Device> {
        return createVirtualDevice(new TtsVirtualDeviceLogic({}, createLogger()));
    }

    /** Simulates `say` finishing the text of the nth `speak` call. */
    function finishSpeech(call: number): void {
        const callback = vi.mocked(say.speak).mock.calls[call]?.[3];
        callback?.('');
    }

    beforeEach(() => {
        vi.mocked(say.speak).mockClear();
        vi.mocked(say.stop).mockClear();
    });

    it('starts not speaking and not queuing', async () => {
        const device = await createDevice();

        expect(device.getDeviceData()).toStrictEqual({ speaking: false, queuing: false, queueLength: 0 });
    });

    it('starts speaking a written text immediately', async () => {
        const device = await createDevice();

        const result = await device.updateDeviceData({ text: 'hello' });

        expect(say.speak).toHaveBeenCalledWith('hello', undefined, 1, expect.any(Function));
        expect(result.values).toStrictEqual({ speaking: true, queuing: false, queueLength: 0 });
    });

    it('speaks queued texts one after another, as soon as the previous one finished', async () => {
        const device = await createDevice();

        await device.updateDeviceData({ queuing: true, text: 'first' });
        const result = await device.updateDeviceData({ text: 'second' });

        expect(result.values).toStrictEqual({ speaking: true, queuing: true, queueLength: 1 });
        expect(say.speak).toHaveBeenCalledTimes(1);
        expect(say.speak).toHaveBeenLastCalledWith('first', undefined, 1, expect.any(Function));

        finishSpeech(0);
        await device.refresh();

        expect(say.speak).toHaveBeenCalledTimes(2);
        expect(say.speak).toHaveBeenLastCalledWith('second', undefined, 1, expect.any(Function));
        expect(device.getDeviceData()).toStrictEqual({ speaking: true, queuing: true, queueLength: 0 });

        finishSpeech(1);
        await device.refresh();

        expect(device.getDeviceData()).toStrictEqual({ speaking: false, queuing: true, queueLength: 0 });
    });

    it('stops the current text for a new one when not queuing', async () => {
        const device = await createDevice();

        await device.updateDeviceData({ text: 'first' });
        await device.updateDeviceData({ text: 'second' });

        expect(say.stop).toHaveBeenCalledTimes(1);
        expect(say.speak).toHaveBeenLastCalledWith('second', undefined, 1, expect.any(Function));

        // The stopped text's callback must not mark the new one as finished
        finishSpeech(0);
        await device.refresh();

        expect(device.getDeviceData()).toStrictEqual({ speaking: true, queuing: false, queueLength: 0 });
    });

    it('stops speaking and drops the queued texts when closed', async () => {
        const device = await createDevice();
        await device.updateDeviceData({ queuing: true, text: 'first' });
        await device.updateDeviceData({ text: 'second' });

        await device.close();
        finishSpeech(0);

        expect(say.stop).toHaveBeenCalledOnce();
        expect(say.speak).toHaveBeenCalledTimes(1);
    });

    it('applies the queuing setting before the text of the same update', async () => {
        const device = await createDevice();

        await device.updateDeviceData({ text: 'first' });
        const result = await device.updateDeviceData({ text: 'second', queuing: true });

        expect(result.applied).toStrictEqual(['/queuing', '/text']);
        expect(say.stop).not.toHaveBeenCalled();
        expect(result.values).toStrictEqual({ speaking: true, queuing: true, queueLength: 1 });
    });

    it('stores the queuing setting', async () => {
        const device = await createDevice();

        const result = await device.updateDeviceData({ queuing: true });

        expect(result.values).toStrictEqual({ speaking: false, queuing: true, queueLength: 0 });
    });

    it('is refreshed every 175ms', async () => {
        expect((await createDevice()).getRefreshInterval).toBe(175);
    });
});
