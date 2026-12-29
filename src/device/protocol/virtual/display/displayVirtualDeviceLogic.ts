import { Type } from '@sinclair/typebox';
import type { DeviceLogic, DeviceAttributes, UpdateHandlers } from '../../../logic/deviceLogic.js';
import { strProperty } from '../../../attribute/attributeSchema.js';
import { VIRTUAL_DEVICE_FIRMWARE_VERSION, VIRTUAL_DEVICE_TYPE } from '../virtualDeviceInfo.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const displayAttributesSchema = () => Type.Object({
    content: strProperty({ label: 'Content' }),
}, { additionalProperties: false });

type DisplayAttributesSchema = ReturnType<typeof displayAttributesSchema>;

export default class DisplayVirtualDeviceLogic implements DeviceLogic<DisplayAttributesSchema> {
    public readonly type = VIRTUAL_DEVICE_TYPE;

    public readonly info = { deviceModel: 'display', fwVersion: VIRTUAL_DEVICE_FIRMWARE_VERSION };

    private readonly schema = displayAttributesSchema();

    private content = '';

    public async probe(): Promise<boolean> {
        return Promise.resolve(true);
    }

    public getAttributes(): DeviceAttributes<DisplayAttributesSchema> {
        return { schema: this.schema, values: { content: this.content } };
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
