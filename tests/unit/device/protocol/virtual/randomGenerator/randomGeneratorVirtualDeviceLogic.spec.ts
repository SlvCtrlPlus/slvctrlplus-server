import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import RandomGeneratorVirtualDeviceLogic
    from '../../../../../../src/device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceLogic.js';
import { createLogger, createVirtualDevice } from '../createVirtualDevice.js';

async function flushQueue(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await new Promise<void>((resolve) => {
            setImmediate(resolve);
        });
    }
}

describe('RandomGeneratorVirtualDeviceLogic', () => {
    beforeEach(() => {
        // setImmediate stays real, the device's queue needs it
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('rejects a config whose min is not less than its max', () => {
        expect(() => new RandomGeneratorVirtualDeviceLogic({ min: 3, max: 3 }, new EventEmitter())).toThrow('min (3) must be less than max (3)');
    });

    it('starts with a number within the configured range, which is part of the schema', async () => {
        const logger = createLogger();
        const logic = new RandomGeneratorVirtualDeviceLogic({ min: 1, max: 3 }, new EventEmitter());
        const device = await createVirtualDevice(logic, logger);

        expect([1, 2, 3]).toContain(device.getDeviceData().value);
        expect(logic.getAttributes().schema.properties.value).toMatchObject({ minimum: 1, maximum: 3 });
        expect(logger.warn).not.toHaveBeenCalled();

        await device.close();
    });

    it('has a new number within the configured range every 100ms, different from the previous one', async () => {
        const device = await createVirtualDevice(new RandomGeneratorVirtualDeviceLogic({ min: 1, max: 3 }, new EventEmitter()));

        for (let i = 0; i < 5; i++) {
            const previous = device.getDeviceData().value;

            vi.advanceTimersByTime(100);
            await flushQueue();

            const { value } = device.getDeviceData();
            expect(value).toBeGreaterThanOrEqual(1);
            expect(value).toBeLessThanOrEqual(3);
            expect(value).not.toBe(previous);
        }

        await device.close();
    });

    it('stops changing the number when closed', async () => {
        const device = await createVirtualDevice(new RandomGeneratorVirtualDeviceLogic({ min: 1, max: 3 }, new EventEmitter()));

        await device.close();
        const data = device.getDeviceData();
        vi.advanceTimersByTime(250);
        await flushQueue();

        expect(device.getDeviceData()).toStrictEqual(data);
    });
});
