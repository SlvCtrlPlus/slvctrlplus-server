import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mock } from 'vitest-mock-extended';
import say from 'say';
import TtsVirtualDeviceLogic from '../../../../../../src/device/protocol/virtual/audio/ttsVirtualDeviceLogic.js';
import Logger from '../../../../../../src/logging/Logger.js';

vi.mock('say', () => ({ default: { speak: vi.fn(), stop: vi.fn() } }));

describe('TtsVirtualDeviceLogic', async () => {

    function createLogic(): TtsVirtualDeviceLogic {
        const logger = mock<Logger>();
        logger.child.mockReturnValue(mock<Logger>());

        return new TtsVirtualDeviceLogic({}, logger);
    }

    const initialData = { speaking: false, queuing: false, queueLength: 0 };

    /** Simulates `say` finishing the text of the nth `speak` call. */
    function finishSpeech(call: number): void {
        const callback = vi.mocked(say.speak).mock.calls[call]?.[3];
        callback?.('');
    }

    beforeEach(() => {
        vi.mocked(say.speak).mockClear();
        vi.mocked(say.stop).mockClear();
    });

    it('starts speaking a written text immediately', async () => {
        const logic = createLogic();

        const data = await logic.applyDeviceData(initialData, { text: 'hello' });

        expect(say.speak).toHaveBeenCalledWith('hello', undefined, 1, expect.any(Function));
        expect(data).toStrictEqual({ speaking: true, queuing: false, queueLength: 0 });
    });

    it('speaks queued texts one after another, as soon as the previous one finished', async () => {
        const logic = createLogic();
        const queuingData = { ...initialData, queuing: true };

        await logic.applyDeviceData(queuingData, { text: 'first' });
        const data = await logic.applyDeviceData(queuingData, { text: 'second' });

        expect(data).toStrictEqual({ speaking: true, queuing: true, queueLength: 1 });
        expect(say.speak).toHaveBeenCalledTimes(1);
        expect(say.speak).toHaveBeenLastCalledWith('first', undefined, 1, expect.any(Function));

        finishSpeech(0);

        expect(say.speak).toHaveBeenCalledTimes(2);
        expect(say.speak).toHaveBeenLastCalledWith('second', undefined, 1, expect.any(Function));
        expect(await logic.refresh(data)).toStrictEqual({ speaking: true, queuing: true, queueLength: 0 });

        finishSpeech(1);

        expect(await logic.refresh(data)).toStrictEqual({ speaking: false, queuing: true, queueLength: 0 });
    });

    it('stops the current text for a new one when not queuing', async () => {
        const logic = createLogic();

        await logic.applyDeviceData(initialData, { text: 'first' });
        const data = await logic.applyDeviceData(initialData, { text: 'second' });

        expect(say.stop).toHaveBeenCalledTimes(1);
        expect(say.speak).toHaveBeenLastCalledWith('second', undefined, 1, expect.any(Function));

        // The stopped text's callback must not mark the new one as finished
        finishSpeech(0);

        expect(await logic.refresh(data)).toStrictEqual({ speaking: true, queuing: false, queueLength: 0 });
    });

    it('applies the queuing setting of the same update to its text', async () => {
        const logic = createLogic();

        await logic.applyDeviceData(initialData, { text: 'first' });
        const data = await logic.applyDeviceData(initialData, { text: 'second', queuing: true });

        expect(say.stop).not.toHaveBeenCalled();
        expect(data).toStrictEqual({ speaking: true, queuing: true, queueLength: 1 });
    });

    it('returns the other attributes of an update in the new data, but not the text', async () => {
        const logic = createLogic();

        const data = await logic.applyDeviceData(initialData, { text: 'hello', queuing: true });

        expect(data).toStrictEqual({ queuing: true, speaking: true, queueLength: 0 });
    });
});
