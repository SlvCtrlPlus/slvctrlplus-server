import { Exclude, Expose } from 'class-transformer';
import { ValuePointer } from '@sinclair/typebox/value';
import DeviceState from './deviceState.js';
import type { EventEmitter } from 'events';
import type { DeviceId } from './deviceId.js';
import type Logger from '../logging/Logger.js';
import type AttributesValidator from './attribute/attributesValidator.js';
import type { AttributeError } from './attribute/attributesValidator.js';
import { readOnlyErrors } from './attribute/attributeSchema.js';
import { SequentialTaskQueue } from '@timesplinter/sequential-task-queue';
import DeviceClosedError from './deviceClosedError.js';
import type { AnyDeviceLogic, DeviceAttributes, DeviceInfo, DeviceNotification, DeviceNotifications } from './logic/deviceLogic.js';
import type DeviceReadableTransport from './transport/deviceReadableTransport.js';
import type { TransportInfo } from './transport/deviceReadableTransport.js';
import type { DropFirst } from '../types.js';
import { logError } from '../util/error.js';
import { pointerTo } from '../util/jsonPointer.js';
import { deepMerge } from '../util/objects.js';
import { normalizeError } from '../util/typeUtils.js';

/** An update as sent by a client: the attributes to change, not checked against the schema of the device yet. */
export type DeviceUpdate = Record<string, unknown>;

/** Whether an update received from a client has the shape of an update: an object of attribute values. */
export const isDeviceUpdate = (value: unknown): value is DeviceUpdate =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** `invalid`: nothing was sent for the attribute. `failed`: the device couldn't apply it. */
type DeviceUpdateErrorReason = 'invalid' | 'failed';

type DeviceUpdateError = AttributeError & { reason: DeviceUpdateErrorReason };

export type DeviceUpdateResult = {
    /** The attribute values after the update. */
    values: DeviceAttributes['values'];
    /** JSON pointers of the applied attributes. */
    applied: string[];
    errors: DeviceUpdateError[];
};

export type AnyDeviceNotification = DeviceNotification<DeviceNotifications>;

export type DeviceError = {
    reason: string;
    occurredAt: Date;
};

export enum DeviceEvent {
    deviceDisconnected = 'deviceDisconnected',
    deviceRefreshed = 'deviceRefreshed',
    deviceNotification = 'deviceNotification',
}

type DeviceEventMap = {
    [DeviceEvent.deviceRefreshed]: [device: Device];
    [DeviceEvent.deviceDisconnected]: [device: Device];
    [DeviceEvent.deviceNotification]: [device: Device, notification: AnyDeviceNotification];
};

/** How the server knows and lists the device. */
export type DeviceRegistrationInfo = {
    deviceId: DeviceId;
    deviceName: string;
    provider: string;
    connectedSince: Date;
};

/**
 * A connected device. Its attributes are owned by its logic, which talks to the hardware (see `DeviceLogic`); the device
 * doesn't store them. It calls the logic one call at a time.
 *
 * Not typed by its schema: the types are checked in the logic, the device checks values against the schema at runtime.
 */
@Exclude()
export default class Device {
    @Expose()
    protected readonly deviceId: DeviceId;

    @Expose()
    protected readonly connectedSince: Date;

    @Expose()
    protected readonly deviceName: string;

    @Expose()
    protected readonly provider: string;

    @Expose()
    protected state: DeviceState;

    @Expose()
    protected errorInfo: DeviceError | undefined;

    @Expose()
    protected lastRefresh: Date | undefined;

    private readonly logic: AnyDeviceLogic;

    private readonly logger: Logger;

    /** The connection to the device, if it has one. Closed after the logic; the device closes when it closes. */
    private readonly transport: DeviceReadableTransport | undefined;

    private readonly attributesValidator: AttributesValidator;

    /** About values not matching the schema, so it's logged once and not on every refresh. */
    private lastWarning = '';

    private closePromise?: Promise<void>;

    /** Runs updates, refreshes, changes reported by the logic and the close of this device one after the other. */
    private readonly operationQueue: SequentialTaskQueue = new SequentialTaskQueue();

    private readonly eventEmitter: EventEmitter;

    public constructor(
        registrationInfo: DeviceRegistrationInfo,
        logic: AnyDeviceLogic,
        attributesValidator: AttributesValidator,
        eventEmitter: EventEmitter,
        logger: Logger,
        transport?: DeviceReadableTransport,
    ) {
        this.deviceId = registrationInfo.deviceId;
        this.deviceName = registrationInfo.deviceName;
        this.provider = registrationInfo.provider;
        this.connectedSince = registrationInfo.connectedSince;
        this.logic = logic;
        this.attributesValidator = attributesValidator;
        this.eventEmitter = eventEmitter;
        this.logger = logger.child({ name: `${Device.name}.${registrationInfo.deviceId}` });
        this.state = DeviceState.ready;
        this.transport = transport;
        this.warnIfReportedInvalid();
        this.listenToLogic();
        this.listenToTransport();
    }

    public get getDeviceId(): DeviceId {
        return this.deviceId;
    }

    public get getDeviceName(): string {
        return this.deviceName;
    }

    public get getProvider(): string {
        return this.provider;
    }

    public get getRefreshInterval(): number | undefined {
        return this.logic.pollInterval;
    }

    public get getState(): DeviceState {
        return this.state;
    }

    public async refresh(): Promise<void>
    {
        return this.operationQueue.push(async () => this.performRefresh());
    }

    public getDeviceData(): DeviceAttributes['values'] {
        return structuredClone(this.attributes.values);
    }

    public on<K extends DeviceEvent>(event: K, listener: (...args: DeviceEventMap[K]) => void): void
    {
        this.eventEmitter.on(event, listener);
    }

    public async close(): Promise<void>
    {
        if (undefined !== this.closePromise) {
            return this.closePromise;
        }

        // closing right away, so updates and refreshes still waiting in the queue are rejected without being applied
        this.state = DeviceState.closing;
        this.closePromise = this.operationQueue.push(async () => this.performClose());

        return this.closePromise;
    }

    /**
     * Apply a partial attribute update. Updates are queued and run one after the other.
     *
     * The attributes are applied one by one, in the order of the logic's `updateHandlers()`:
     * 1. Not an attribute of the current schema, or read-only → error `invalid`, nothing sent
     * 2. Value doesn't match the current schema → error `invalid`, nothing sent
     * 3. Run its handler (device is busy meanwhile). Throws → error `failed`, otherwise applied
     * 4. The next attribute is checked against the schema the device has then
     *
     * Attributes without a handler → error `invalid`. Attributes whose turn comes after a close started → error
     * `failed`, nothing sent. In the error state, all attributes → error `failed`, nothing sent.
     * @throws DeviceClosedError if the device is closing or closed when the update's turn comes.
     */
    public async updateDeviceData(update: DeviceUpdate): Promise<DeviceUpdateResult> {
        return this.operationQueue.push(async () => this.performUpdate(update));
    }

    /** Identifies the protocol of the device, e.g. `zc95`. */
    @Expose()
    protected get type(): string {
        return this.logic.type;
    }

    /** The JSON Schema of the current attributes (shape, validation, metadata) and their values. */
    @Expose()
    protected get attributes(): DeviceAttributes {
        return this.logic.getAttributes();
    }

    /** What the device tells about itself, e.g. `{ fwVersion: '1.2.3' }`. Differs per protocol. */
    @Expose()
    protected get info(): DeviceInfo {
        return this.logic.info;
    }

    /** e.g. `{ type: 'ble', rssi: -90 }`, none for devices without a transport of their own. */
    @Expose({ name: 'transport' })
    protected get transportInfo(): TransportInfo | undefined {
        return this.transport?.getInfo();
    }

    private get isClosingOrClosed(): boolean {
        return this.state === DeviceState.closing || this.state === DeviceState.closed;
    }

    private listenToLogic(): void {
        this.logic.events?.on('attributesChanged', () => this.enqueueChange());
        this.logic.events?.on('failure', reason => this.enqueueChange(() => this.setError(reason)));
        this.logic.events?.on('recovery', () => this.enqueueChange(() => this.clearError()));
        this.logic.events?.on('notification', notification => {
            this.emit(DeviceEvent.deviceNotification, notification);
        });
        this.logic.events?.on('disconnect', () => this.closeUnawaited('Error closing device after it disconnected'));
    }

    private listenToTransport(): void {
        this.transport?.onClose(() => this.closeUnawaited('Error closing device after transport close'));
        this.transport?.onInfoChange?.(() => this.enqueueChange());
    }

    /** The close is queued behind the running operation, which therefore must not wait for it. */
    private closeUnawaited(errorMessage: string): void {
        this.close().catch((e: unknown) => logError(this.logger, errorMessage, e));
    }

    private emit<K extends DeviceEvent>(eventName: K, ...args: DropFirst<DeviceEventMap[K]>): void
    {
        this.eventEmitter.emit(eventName, this, ...args);
    }

    /**
     * Something changed without a call of the device: once it's its turn, `apply` it and
     * announce the device. Skipped if the device is closing or closed; failures are logged.
     */
    private enqueueChange(apply?: () => void): void {
        this.operationQueue.push(() => {
            if (this.isClosingOrClosed) {
                return;
            }

            apply?.();
            this.warnIfReportedInvalid();
            this.updateLastRefresh();
        }).catch((e: unknown) => logError(this.logger, 'Could not handle a change of the device', e));
    }

    private updateLastRefresh(): void
    {
        this.lastRefresh = new Date();
        this.emit(DeviceEvent.deviceRefreshed);
    }

    private async performRefresh(): Promise<void> {
        if (this.isClosingOrClosed) {
            throw new DeviceClosedError('Cannot refresh device as it is closed or closing');
        }

        if (this.state === DeviceState.error) {
            return;
        }

        try {
            await this.logic.poll?.();
        } finally {
            // also if it failed, as changes made before the failure are kept
            this.warnIfReportedInvalid();
            this.updateLastRefresh();
        }
    }

    private async performUpdate(update: DeviceUpdate): Promise<DeviceUpdateResult> {
        if (this.isClosingOrClosed) {
            throw new DeviceClosedError('Cannot update device as it is closed or closing');
        }

        // the attributes not handled yet, what's left after all handlers ran can't be written; `undefined` counts as not sent
        const pending = new Map(Object.entries(update).filter(([, value]) => value !== undefined));
        const applied: string[] = [];
        const errors: DeviceUpdateError[] = [];

        if (this.state === DeviceState.error) {
            const message = `not sent, the device has an error: ${this.errorInfo?.reason ?? 'unknown'}`;

            return {
                values: this.getDeviceData(),
                applied,
                errors: [...pending.keys()].map(key => ({ path: pointerTo(key), reason: 'failed', message })),
            };
        }

        this.state = DeviceState.busy;

        try {
            for (const [key, handler] of Object.entries(this.logic.updateHandlers())) {
                const value = pending.get(key);

                if (value === undefined) {
                    continue;
                }

                pending.delete(key);

                const path = pointerTo(key);

                if (undefined !== this.closePromise) {
                    errors.push({ path, reason: 'failed', message: 'not sent, the device is closing' });
                    continue;
                }

                if (!this.isValueFor(handler, key, value)) {
                    errors.push(...this.checkUpdate(key, value).map(error => ({ ...error, reason: 'invalid' as const })));
                    continue;
                }

                try {
                    await handler(value);
                    applied.push(path);
                } catch (e: unknown) {
                    errors.push({ path, reason: 'failed', message: normalizeError(e).message });
                }

                // also if it failed, as changes made before the failure are kept
                this.warnIfReportedInvalid();
            }
        } finally {
            // a close started meanwhile keeps its state
            if (undefined === this.closePromise) {
                this.state = DeviceState.ready;
            }
        }

        // no handler, so none of them can be written: only find out why
        for (const [key, value] of pending) {
            const reasons = this.checkUpdate(key, value);

            if (reasons.length === 0) {
                reasons.push({ path: pointerTo(key), message: 'can not be written' });
            }

            errors.push(...reasons.map(error => ({ ...error, reason: 'invalid' as const })));
        }

        this.updateLastRefresh();

        return {
            values: this.getDeviceData(),
            applied,
            errors,
        };
    }

    private async performClose(): Promise<void>
    {
        try {
            try {
                await this.logic.close();
            } finally {
                await this.transport?.close();
            }
        } finally {
            this.attributesValidator.dispose();
            this.state = DeviceState.closed;
            this.emit(DeviceEvent.deviceDisconnected);
        }
    }

    /**
     * Whether `handler`, the one of attribute `key`, can take `value`: the type it takes is derived from the schema checked
     * here. The compiler can't verify that, it relies on this check.
     */
    private isValueFor<T>(handler: (value: T) => Promise<void>, key: string, value: unknown): value is T {
        return this.checkUpdate(key, value).length === 0;
    }

    /**
     * What's wrong with `value`, sent by a client for attribute `key`. It's checked as part of the current values, as nested
     * values may be sent partially.
     */
    private checkUpdate(key: string, value: unknown): AttributeError[] {
        const { schema, values } = this.attributes;
        const sent = { [key]: value };
        const patched = { ...values, [key]: deepMerge(values[key], value) };
        const notWritable = readOnlyErrors({ schema, values: sent });

        if (notWritable.length > 0) {
            return notWritable;
        }

        // only errors about what was sent: a wrong value the device reported must not block the update
        return this.attributesValidator.check({ schema, values: patched }).filter(({ path }) => ValuePointer.Has(sent, path));
    }

    /** The values are what the device has, so they're used also if they don't match the schema: only a warning. */
    private warnIfReportedInvalid(): void {
        const warning = this.attributesValidator.check(this.attributes).map(({ path, message }) => `${path} ${message}`).join(', ');

        if ('' !== warning && warning !== this.lastWarning) {
            this.logger.warn(`Device data does not match the schema: ${warning}`);
        }

        this.lastWarning = warning;
    }

    private setError(reason: string): void {
        this.state = DeviceState.error;
        this.errorInfo = { reason, occurredAt: new Date() };
    }

    private clearError(): void {
        this.state = DeviceState.ready;
        this.errorInfo = undefined;
    }
}
