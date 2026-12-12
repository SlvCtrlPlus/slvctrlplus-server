import { describe, it, expect, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import { EventEmitter } from 'events';
import VirtualDevice from '../../../../../src/device/protocol/virtual/virtualDevice.js';
import VirtualDeviceLogic from '../../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import type { VirtualDeviceSetup, VirtualDeviceUpdateHandlers } from '../../../../../src/device/protocol/virtual/virtualDeviceLogic.js';
import { intProperty, strProperty } from '../../../../../src/device/attribute/attributeSchema.js';
import Logger from '../../../../../src/logging/Logger.js';
import DeviceState from '../../../../../src/device/deviceState.js';
import { DeviceEvent } from '../../../../../src/device/device.js';
import { DeviceId } from '../../../../../src/device/deviceId.js';
import { createValidatorFactory } from '../../../schemaValidation/createValidatorFactory.js';

const testAttributesSchema = Type.Object({
    label: strProperty({ label: 'Label' }),
    changes: intProperty({ label: 'Changes' }),
});

type TestAttributes = Static<typeof testAttributesSchema>;

class TestVirtualDeviceLogic extends VirtualDeviceLogic<typeof testAttributesSchema> {
    public constructor() {
        super({});
    }

    public configureDevice(): VirtualDeviceSetup<typeof testAttributesSchema> {
        return { schema: testAttributesSchema, data: { label: 'initial', changes: 0 } };
    }

    public updateHandlers(): VirtualDeviceUpdateHandlers<typeof testAttributesSchema> {
        return {
            label: async (label, data) => Promise.resolve({ ...data, label }),
            changes: async (changes, data) => Promise.resolve({ ...data, changes }),
        };
    }
}

/** Counts the label updates instead of applying them. */
class CountingVirtualDeviceLogic extends TestVirtualDeviceLogic {
    public override updateHandlers(): VirtualDeviceUpdateHandlers<typeof testAttributesSchema> {
        return {
            ...super.updateHandlers(),
            label: async (_label, data) => Promise.resolve({ ...data, changes: data.changes + 1 }),
        };
    }

    public override async refresh(data: TestAttributes): Promise<TestAttributes> {
        return Promise.resolve({ ...data, label: 'refreshed' });
    }
}

describe('VirtualDevice', () => {

    function createDevice(logic: TestVirtualDeviceLogic = new TestVirtualDeviceLogic()): VirtualDevice<TestVirtualDeviceLogic> {
        return new VirtualDevice(
            {
                deviceId: DeviceId.create('device-id'),
                deviceName: 'device name',
                provider: 'virtual',
                connectedSince: new Date(),
                controllable: true,
            },
            '1.0.0',
            'test',
            {},
            logic,
            createValidatorFactory(),
            new EventEmitter(),
            mock<Logger>(),
        );
    }

    it('stores the data the logic returns for an update, and emits one refresh event', async () => {
        const device = createDevice(new CountingVirtualDeviceLogic());
        const onRefreshed = vi.fn();
        device.on(DeviceEvent.deviceRefreshed, onRefreshed);

        await device.updateDeviceData({ label: 'changed' });

        expect(device.getDeviceData()).toStrictEqual({ label: 'initial', changes: 1 });
        expect(onRefreshed).toHaveBeenCalledTimes(1);
    });

    it('stores the data the logic returns for a refresh', async () => {
        const device = createDevice(new CountingVirtualDeviceLogic());

        await device.refresh();

        expect(device.getDeviceData()).toStrictEqual({ label: 'refreshed', changes: 0 });
    });

    it('reports errors of the logic and is ready again afterwards', async () => {
        const logic = new TestVirtualDeviceLogic();
        logic.updateHandlers = (): VirtualDeviceUpdateHandlers<typeof testAttributesSchema> => ({
            label: async () => Promise.reject(new Error('cannot apply')),
            changes: async (changes, data) => Promise.resolve({ ...data, changes }),
        });
        const device = createDevice(logic);

        const result = await device.updateDeviceData({ label: 'changed', changes: 1 });

        expect(result.errors).toStrictEqual([{ path: '/label', reason: 'failed', message: 'cannot apply' }]);
        expect(result.deviceData).toStrictEqual({ label: 'initial', changes: 1 });
        expect(device.getState).toBe(DeviceState.ready);
    });
});
