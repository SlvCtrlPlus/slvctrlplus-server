import type { DeviceLogic, DeviceAttributes, UpdateHandlers } from '../../../logic/deviceLogic.js';
import { VIRTUAL_DEVICE_TYPE } from '../virtualDeviceType.js';
import { displayAttributesSchema } from './displayAttributesSchema.js';
import type { DisplayAttributesSchema } from './displayAttributesSchema.js';

export default class DisplayVirtualDeviceLogic implements DeviceLogic<DisplayAttributesSchema> {
    public readonly type = VIRTUAL_DEVICE_TYPE;

    public readonly info = { deviceModel: 'display', fwVersion: '1.0.0' };

    private content = '';

    public getAttributes(): DeviceAttributes<DisplayAttributesSchema> {
        return { schema: displayAttributesSchema, values: { content: this.content } };
    }

    public updateHandlers(): UpdateHandlers<DisplayAttributesSchema> {
        return {
            content: async (content): Promise<void> => {
                this.content = content;

                return Promise.resolve();
            },
        };
    }

    public async close(): Promise<void> {
        return Promise.resolve();
    }
}
