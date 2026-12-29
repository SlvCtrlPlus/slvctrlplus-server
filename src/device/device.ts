import { Exclude, Expose } from 'class-transformer';
import DeviceState from './deviceState.js';
import type { EventEmitter } from 'events';
import type { DeviceId } from './deviceId.js';
import type Logger from '../logging/Logger.js';
import { TypeGuard } from '@sinclair/typebox';
import type { TObject, TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type JsonSchemaValidatorFactory from '../schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../schemaValidation/JsonSchemaValidator.js';
import { SequentialTaskQueue } from '@timesplinter/sequential-task-queue';
import DeviceClosedError from './deviceClosedError.js';
import type { AnyDeviceLogic, DeviceAttributeValues, DeviceAttributes, DeviceNotification, DeviceNotifications } from './logic/deviceLogic.js';
import type DeviceReadableTransport from './transport/deviceReadableTransport.js';
import type { TransportInfo } from './transport/deviceReadableTransport.js';
import { logError } from '../util/error.js';
import { normalizeError } from '../util/typeUtils.js';

/** What a device needs of its transport: closing one of them closes the other, its info is serialized. */
export type ManagedTransport = Pick<DeviceReadableTransport, 'onClose' | 'close' | 'getInfo' | 'onInfoChange'>;

/** An update as sent by a client: the attributes to change, not checked against the schema of the device yet. */
export type DeviceUpdate = Record<string, unknown>;

/** Whether an update received from a client has the shape of an update: an object of attribute values. */
export const isDeviceUpdate = (value: unknown): value is DeviceUpdate =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** `invalid`: nothing was sent for the attribute. `failed`: the device couldn't apply it. */
type DeviceUpdateErrorReason = 'invalid' | 'failed';

export type DeviceUpdateError = { path: string, reason: DeviceUpdateErrorReason, message: string };

export type DeviceUpdateResult = {
    /** The attribute values after the update. */
    values: DeviceAttributeValues;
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
 * A connected device. Its attributes are owned by its logic, which talks to the hardware (see `DeviceLogic`);
 * the device calls the logic one call at a time and keeps the last state it got from it.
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

    /** The JSON Schema of the current attributes (shape, validation, metadata) and their values. */
    @Expose()
    protected attributes: DeviceAttributes;

    private readonly logic: AnyDeviceLogic;

    private readonly logger: Logger;

    /** The connection to the device, if it has one. Closed after the logic; the device closes when it closes. */
    private readonly transport: ManagedTransport | undefined;

    private readonly validatorFactory: JsonSchemaValidatorFactory;

    private validator: JsonSchemaValidator<TObject>;

    /** The last warning about data not matching the schema, so it's logged once and not on every refresh. */
    private dataWarning: string | undefined;

    private closePromise?: Promise<void>;

    /** Runs updates, refreshes, changes reported by the logic and the close of this device one after the other. */
    private readonly operationQueue: SequentialTaskQueue = new SequentialTaskQueue();

    private readonly eventEmitter: EventEmitter;

    public constructor(
        registrationInfo: DeviceRegistrationInfo,
        logic: AnyDeviceLogic,
        validatorFactory: JsonSchemaValidatorFactory,
        eventEmitter: EventEmitter,
        logger: Logger,
        transport?: ManagedTransport,
    ) {
        const { schema, values } = logic.getAttributes();

        this.deviceId = registrationInfo.deviceId;
        this.deviceName = registrationInfo.deviceName;
        this.provider = registrationInfo.provider;
        this.connectedSince = registrationInfo.connectedSince;
        this.logic = logic;
        this.attributes = { schema, values: structuredClone(values) };
        this.validatorFactory = validatorFactory;
        this.validator = validatorFactory.create(schema);
        this.eventEmitter = eventEmitter;
        this.logger = logger.child({ name: `${Device.name}.${registrationInfo.deviceId}` });
        this.state = DeviceState.ready;
        this.transport = transport;
        this.warnIfDataInvalid();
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

    public getDeviceData(): DeviceAttributeValues {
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
     * 4. Take the state of the logic, so the next attribute is checked against the schema the device has now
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

    @Expose()
    protected get deviceModel(): string | undefined {
        return this.logic.info.deviceModel;
    }

    @Expose()
    protected get fwVersion(): string | number | undefined {
        return this.logic.info.fwVersion;
    }

    @Expose()
    protected get protocolVersion(): number | undefined {
        return this.logic.info.protocolVersion;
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
        this.logic.events?.on('failure', reason => this.enqueueChange(() => {
            this.takeError(reason);
        }));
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

    private emit(eventName: DeviceEvent.deviceRefreshed | DeviceEvent.deviceDisconnected): void;
    private emit(eventName: DeviceEvent.deviceNotification, notification: AnyDeviceNotification): void;
    private emit(eventName: DeviceEvent, ...args: unknown[]): void
    {
        this.eventEmitter.emit(eventName, this, ...args);
    }

    /**
     * Something changed without a call of the device: once it's its turn, `apply` it, take the state of the logic
     * and announce the device. Skipped if the device is closing or closed; failures are logged.
     */
    private enqueueChange(apply?: () => void): void {
        this.operationQueue.push(() => {
            if (this.isClosingOrClosed) {
                return;
            }

            apply?.();
            this.takeLogicState();
            this.updateLastRefresh();
        }).catch((e: unknown) => logError(this.logger, 'Could not take over a change of the device', e));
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
            this.takeLogicState();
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
                errors: [...pending.keys()].map(key => ({ path: `/${key}`, reason: 'failed', message })),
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

                const path = `/${key}`;

                if (undefined !== this.closePromise) {
                    errors.push({ path, reason: 'failed', message: 'not sent, the device is closing' });
                    continue;
                }

                if (!this.isValueFor(handler, key, value)) {
                    errors.push(...this.checkAttribute(key, value));
                    continue;
                }

                try {
                    await handler(value);
                    applied.push(path);
                } catch (e: unknown) {
                    errors.push({ path, reason: 'failed', message: normalizeError(e).message });
                }

                // also if it failed, as changes made before the failure are kept
                this.takeLogicState();
            }
        } finally {
            // a close started meanwhile keeps its state
            if (undefined === this.closePromise) {
                this.state = DeviceState.ready;
            }
        }

        // no handler, so none of them can be written: only find out why
        for (const [key, value] of pending) {
            const reasons = this.checkAttribute(key, value);

            if (reasons.length === 0) {
                reasons.push({ path: `/${key}`, reason: 'invalid', message: 'can not be written' });
            }

            errors.push(...reasons);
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
            this.validator.dispose();
            this.state = DeviceState.closed;
            this.emit(DeviceEvent.deviceDisconnected);
        }
    }

    /**
     * Whether `handler`, the one of attribute `key`, can take `value`: the type it takes is derived from the schema checked
     * here. The compiler can't verify that, it relies on this check.
     */
    private isValueFor<T>(handler: (value: T) => Promise<void>, key: string, value: unknown): value is T {
        return this.checkAttribute(key, value).length === 0;
    }

    /** Errors of `value` for attribute `key`, checked against the current schema and values. */
    private checkAttribute(key: string, value: unknown): DeviceUpdateError[] {
        const path = `/${key}`;
        const { schema, values } = this.attributes;
        const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;

        if (property === undefined) {
            return [{ path, reason: 'invalid', message: 'is not an attribute of the device' }];
        }

        const readOnlyPaths = Device.findReadOnlyPaths(property, value, path);

        if (readOnlyPaths.length > 0) {
            return readOnlyPaths.map(readOnlyPath => ({ path: readOnlyPath, reason: 'invalid', message: 'must not be written (read-only)' }));
        }

        if (this.validator.validate({ ...values, [key]: Device.deepMerge(values[key], value) })) {
            return [];
        }

        // only errors of the sent values: stored values not matching the schema must not block the update
        const sentPaths = Device.findValuePaths(value, path);
        const isSent = (errorPath: string): boolean => sentPaths.some(sentPath =>
            errorPath === sentPath || errorPath.startsWith(`${sentPath}/`) || sentPath.startsWith(`${errorPath}/`));

        const errors = this.validator.getValidationErrors();
        // the errors of the single choices of a `oneOf` (one per choice) only repeat the `oneOf` error
        const oneOfSchemaPaths = errors.filter(error => error.keyword === 'oneOf').map(error => `${error.schemaPath}/`);

        return errors.flatMap((error): DeviceUpdateError[] => {
            if (oneOfSchemaPaths.some(oneOfSchemaPath => error.schemaPath.startsWith(oneOfSchemaPath))) {
                return [];
            }

            const additionalProperty: unknown = error.params.additionalProperty;
            const missingProperty: unknown = error.params.missingProperty;
            const nestedProperty = typeof additionalProperty === 'string' ? additionalProperty : missingProperty;
            const errorPath = typeof nestedProperty === 'string' ? `${error.instancePath}/${nestedProperty}` : error.instancePath;

            if (!isSent(errorPath)) {
                return [];
            }

            return typeof additionalProperty === 'string'
                ? [{ path: errorPath, reason: 'invalid', message: 'is not an attribute of the device' }]
                : [{ path: error.instancePath, reason: 'invalid', message: error.message ?? 'validation failed' }];
        });
    }

    /**
     * Copies the values, so the logic and the device never share it. Schemas are shared, they're not changed; a new
     * one is only compiled if it differs by content.
     * The values are what the device reported, so they're taken also if they don't match the schema, with a warning.
     */
    private takeLogicState(): void {
        const { schema, values } = this.logic.getAttributes();

        this.attributes.values = structuredClone(values);

        if (schema !== this.attributes.schema && !Value.Equal(schema, this.attributes.schema)) {
            try {
                const validator = this.validatorFactory.create(schema);
                this.validator.dispose();
                this.validator = validator;
                this.attributes.schema = schema;
            } catch (e: unknown) {
                logError(this.logger, 'Could not switch to the new schema, keeping the previous one', e);
            }
        }

        this.warnIfDataInvalid();
    }

    private takeError(reason: string | undefined): void {
        this.state = undefined === reason ? DeviceState.ready : DeviceState.error;
        this.errorInfo = undefined === reason ? undefined : { reason, occurredAt: new Date() };
    }

    private warnIfDataInvalid(): void {
        const warning = this.validator.validate(this.attributes.values) ? undefined : this.validator.getValidationErrorsAsText();

        if (undefined !== warning && warning !== this.dataWarning) {
            this.logger.warn(`Device data does not match the schema: ${warning}`);
        }

        this.dataWarning = warning;
    }

    /** JSON pointers of all values in `value`, objects are followed down to their values. */
    private static findValuePaths(value: unknown, path: string): string[] {
        if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).length === 0) {
            return [path];
        }

        return Object.entries(value).flatMap(([key, nestedValue]) => Device.findValuePaths(nestedValue, `${path}/${key}`));
    }

    /** JSON pointers of all values in `value` the schema marks `readOnly`. */
    private static findReadOnlyPaths(schema: TSchema, value: unknown, path: string): string[] {
        if (schema.readOnly === true) {
            return [path];
        }

        if (!TypeGuard.IsObject(schema) || typeof value !== 'object' || value === null || Array.isArray(value)) {
            return [];
        }

        return Object.entries(value).flatMap(([key, nestedValue]) => {
            const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;

            return undefined === property || undefined === nestedValue ? [] : Device.findReadOnlyPaths(property, nestedValue, `${path}/${key}`);
        });
    }

    /**
     * Generic recursive deep-merge: object keys are merged recursively,
     * scalars and arrays are replaced by the incoming value.
     */
    private static deepMerge(target: unknown, source: unknown): unknown {
        if (
            typeof target !== 'object' || target === null || Array.isArray(target)
            || typeof source !== 'object' || source === null || Array.isArray(source)
        ) {
            return source;
        }

        const result: Record<string, unknown> = { ...target };

        for (const [key, sourceVal] of Object.entries(source)) {
            if (sourceVal !== undefined) {
                // defined, not assigned: assigning `__proto__` would change the prototype instead of adding the key
                Object.defineProperty(result, key, {
                    value: Device.deepMerge(result[key], sourceVal),
                    enumerable: true,
                    writable: true,
                    configurable: true,
                });
            }
        }

        return result;
    }
}
