import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PassThrough } from 'stream';
import PiperVirtualDeviceLogic from '../../../../../../src/device/protocol/virtual/audio/piperVirtualDeviceLogic.js';
import { spawnProcess } from '../../../../../../src/util/process.js';
import { createLogger, createVirtualDevice } from '../createVirtualDevice.js';

vi.mock('speaker', () => ({ default: vi.fn(function Speaker() {
    return new PassThrough();
}) }));
vi.mock('../../../../../../src/util/process.js', () => ({ spawnProcess: vi.fn() }));

function fakePiperProcess(): { stdin: PassThrough, stdout: PassThrough, stderr: PassThrough, kill: () => void } {
    return { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() };
}

async function flushPromises(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
}

describe('PiperVirtualDeviceLogic', () => {
    beforeEach(() => {
        vi.mocked(spawnProcess).mockReset();
    });

    it('starts piper when probed, so the device only exists once piper runs', async () => {
        vi.mocked(spawnProcess).mockResolvedValue(fakePiperProcess() as never);

        await createVirtualDevice(new PiperVirtualDeviceLogic({ model: 'model.onnx' }, createLogger()));

        expect(spawnProcess).toHaveBeenCalledOnce();
    });

    it('sends a text to piper', async () => {
        const piper = fakePiperProcess();
        vi.mocked(spawnProcess).mockResolvedValue(piper as never);
        const written: string[] = [];
        piper.stdin.on('data', (chunk: Buffer) => written.push(chunk.toString()));
        const device = await createVirtualDevice(new PiperVirtualDeviceLogic({ model: 'model.onnx' }, createLogger()));

        const result = await device.updateDeviceData({ text: 'hello' });
        await flushPromises();

        expect(result.applied).toStrictEqual(['/text']);
        expect(written).toStrictEqual(['hello\n']);
    });

    it('fails to probe if piper cannot be started', async () => {
        vi.mocked(spawnProcess).mockRejectedValue(new Error('piper not found'));

        await expect(new PiperVirtualDeviceLogic({ model: 'model.onnx' }, createLogger()).probe()).rejects.toThrow('piper not found');
    });
});
