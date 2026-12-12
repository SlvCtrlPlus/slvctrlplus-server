import VirtualDeviceLogic from '../virtualDeviceLogic.js';
import type { VirtualDeviceSetup, VirtualDeviceUpdateHandlers } from '../virtualDeviceLogic.js';
import type { NoDeviceConfig } from '../../../deviceConfig.js';
import { Type } from '@sinclair/typebox';
import { strProperty } from '../../../attribute/attributeSchema.js';

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const displayAttributesSchema = () => Type.Object({
    content: strProperty({ label: 'Content' }),
}, { additionalProperties: false });

type DisplayAttributesSchema = ReturnType<typeof displayAttributesSchema>;

export default class DisplayVirtualDeviceLogic extends VirtualDeviceLogic<DisplayAttributesSchema> {
    private static readonly REFRESH_INTERVAL_MS = 175;

    public constructor(config: NoDeviceConfig) {
        super(config);
    }

    public override get refreshInterval(): number {
        return DisplayVirtualDeviceLogic.REFRESH_INTERVAL_MS;
    }

    public override configureDevice(): VirtualDeviceSetup<DisplayAttributesSchema> {
        return {
            schema: displayAttributesSchema(),
            data: {
                content: '',
            },
        };
    }

    public override updateHandlers(): VirtualDeviceUpdateHandlers<DisplayAttributesSchema> {
        return {
            content: async (content, data) => Promise.resolve({ ...data, content }),
        };
    }
}
