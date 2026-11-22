import type { DeviceUpdateError } from './device.js';

/**
 * Thrown when a merged attribute candidate fails schema validation before any
 * device messages are sent. Controllers should map this to a 400 response.
 */
export default class DeviceUpdateValidationError extends Error
{
    public readonly validationErrors: DeviceUpdateError[];

    public constructor(message: string, validationErrors: DeviceUpdateError[]) {
        super(message);
        this.name = 'DeviceUpdateValidationError';
        this.validationErrors = validationErrors;
    }
}
