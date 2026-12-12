import { Exclude, Expose } from 'class-transformer';
import DeviceState from './deviceState.js';
import type { AnyDeviceConfig, NoDeviceConfig } from './deviceConfig.js';
import type { EventEmitter } from 'events';
import type { DeviceId } from './deviceId.js';
import type { JsonObject } from '../types.js';
import type { DropFirst } from '../types.js';
import type Logger from '../logging/Logger.js';
import { TypeGuard } from '@sinclair/typebox';
import type { Static, TObject, TProperties, TReadonly, TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import type JsonSchemaValidatorFactory from '../schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../schemaValidation/JsonSchemaValidator.js';
import { SequentialTaskQueue } from '@timesplinter/sequential-task-queue';
import DeviceClosedError from './deviceClosedError.js';

/** Attribute values of a device, keyed by attribute name. */
export type DeviceAttributeValues = Record<string, unknown>;

/**
 * Attribute schema of a device. At runtime always one object schema (the one of the device's current state);
 * the type may be a union of object schemas (e.g. one per mode).
 */
export type DeviceSchema = TObject;

type ReadOnlyKeys<P extends TProperties> = { [K in keyof P]-?: P[K] extends TReadonly<TSchema> ? K : never }[keyof P];

type WritableKeys<P extends TProperties> = Exclude<keyof P, ReadOnlyKeys<P>>;

type Writable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Recursive deep-partial type for attribute updates sent by clients, derived from the attribute schema.
 * Read-only attributes (see `readOnlyProperty`) are excluded.
 * Distributive over a union of object schemas.
 * Non-object schemas map to their static type; only object keys become optional.
 */
export type DeviceUpdate<T extends TSchema> = T extends TObject<infer P>
    ? { [K in WritableKeys<P>]?: DeviceUpdate<P[K]> } & { [K in ReadOnlyKeys<P>]?: never }
    : Static<T>;

export type AnyDeviceUpdate = DeviceUpdate<TObject>;

/** Whether an update received from a client has the shape of an update: an object of attribute values. */
export const isAnyDeviceUpdate = (value: unknown): value is AnyDeviceUpdate =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

type UpdateKeys<U> = U extends unknown ? keyof U : never;

type UpdateValue<U, K extends PropertyKey> = U extends unknown ? (K extends keyof U ? Exclude<U[K], undefined> : never) : never;

/**
 * One handler per writable top-level attribute (across all object schemas of a union).
 * Handlers run in object order, see `Device.updateDeviceData`.
 */
export type UpdateHandlers<TAttributesSchema extends DeviceSchema> = UpdateHandlerMap<DeviceUpdate<TAttributesSchema>, []>;

/**
 * Handlers generated at runtime, e.g. from the schema, so their keys aren't known to the type system. Neither is
 * their completeness, only the schema check of each value before its handler runs protects them.
 */
export type GeneratedUpdateHandlers = Record<string, UpdateHandler<unknown, [], void>>;

// Method syntax: checks parameters bivariantly, so every device stays assignable to `Device` (same as WithAnyDeviceUpdate).
export type UpdateHandler<TValue, TArgs extends unknown[], TResult> =
    // eslint-disable-next-line @typescript-eslint/method-signature-style
    { handler(value: TValue, ...args: TArgs): Promise<TResult> }['handler'];

// Read-only keys are typed `never` in updates and get no handler.
export type UpdateHandlerMap<U, TArgs extends unknown[], TResult = void> = {
    [K in UpdateKeys<U> as [UpdateValue<U, K>] extends [never] ? never : K]-?: UpdateHandler<UpdateValue<U, K>, TArgs, TResult>;
};

/** `invalid`: nothing was sent for the attribute. `failed`: the device couldn't apply it. */
type DeviceUpdateErrorReason = 'invalid' | 'failed';

export type DeviceUpdateError = { path: string, reason: DeviceUpdateErrorReason, message: string };

export type DeviceUpdateResult<T extends DeviceAttributeValues = DeviceAttributeValues> = {
    deviceData: T;
    /** JSON pointers of the applied attributes. */
    applied: string[];
    errors: DeviceUpdateError[];
};

export type DeviceNotifications = JsonObject;
export type NoDeviceNotifications = Record<never, never>;
type AnyDeviceNotifications = JsonObject;

export type DeviceError = {
    reason: string;
    occurredAt: Date;
};

export enum DeviceEvent {
    deviceDisconnected = 'deviceDisconnected',
    deviceRefreshed = 'deviceRefreshed',
    deviceNotification = 'deviceNotification',
}

type DeviceNotification<TNotifications extends DeviceNotifications> =
    { [K in keyof TNotifications & string]: { type: K, data: TNotifications[K] } }[keyof TNotifications & string];

export type AnyDeviceNotification = DeviceNotification<AnyDeviceNotifications>;

export type DeviceEventMap<
    TDevice extends AnyDevice,
    TNotifications extends DeviceNotifications,
> = {
    [DeviceEvent.deviceRefreshed]: [device: TDevice];
    [DeviceEvent.deviceDisconnected]: [device: TDevice];
    [DeviceEvent.deviceNotification]: [device: TDevice, notification: DeviceNotification<TNotifications>];
};

export type WithAnyDeviceUpdate<D extends AnyDevice> = Omit<D, 'updateDeviceData'> & {
    // Method syntax: this is the AnyDevice type-erasure boundary, and needs to structurally accept
    // any concrete device's narrower updateDeviceData. Property syntax would check
    // parameters contravariantly and break that (see AiroticDevice/Zc95Device/etc. assignability).
    // eslint-disable-next-line @typescript-eslint/method-signature-style
    updateDeviceData(update: AnyDeviceUpdate): Promise<DeviceUpdateResult>;
};

export type AnyDevice = WithAnyDeviceUpdate<Device>;

export type DeviceInfo = {
    deviceId: DeviceId;
    deviceName: string;
    provider: string;
    connectedSince: Date;
    controllable: boolean;
};

@Exclude()
export default abstract class Device<
    TAttributesSchema extends DeviceSchema = TObject,
    TNotifications extends DeviceNotifications = NoDeviceNotifications,
    TConfig extends AnyDeviceConfig = NoDeviceConfig,
> {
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
    protected readonly type: string | undefined; // This field is only here to expose it explicitly

    @Expose()
    protected readonly controllable: boolean;

    @Expose()
    protected lastRefresh: Date | undefined;

    /** JSON Schema describing the device's current attributes (shape, validation, metadata). */
    @Expose({ name: 'attributesSchema' })
    protected dataSchema: TAttributesSchema;

    /** Current attribute values, see `DeviceAttributeValues`. */
    @Expose({ name: 'attributes' })
    protected data: Writable<Static<TAttributesSchema>>;

    @Expose()
    protected readonly config: TConfig;

    protected readonly logger: Logger;

    private readonly validatorFactory: JsonSchemaValidatorFactory;

    private validator: JsonSchemaValidator<TAttributesSchema>;

    /** Set by `setSchema`, taken over at the end of the step, see `settle`. */
    private nextSchema: TAttributesSchema | undefined;

    /** Whether a step (handler, refresh, enqueued operation) is running, see `setSchema`. */
    private inStep = false;

    /** The last warning about data not matching the schema, so it's logged once and not on every refresh. */
    private dataWarning: string | undefined;

    private closePromise?: Promise<void>;

    /** Runs updates, refreshes, enqueued operations and the close of this device one after the other. */
    private readonly operationQueue: SequentialTaskQueue = new SequentialTaskQueue();

    private readonly eventEmitter: EventEmitter;

    protected constructor(
        deviceInfo: DeviceInfo,
        attributesSchema: TAttributesSchema,
        attributes: Static<TAttributesSchema>,
        validatorFactory: JsonSchemaValidatorFactory,
        config: TConfig,
        eventEmitter: EventEmitter,
        logger: Logger,
    ) {
        this.deviceId = deviceInfo.deviceId;
        this.deviceName = deviceInfo.deviceName;
        this.provider = deviceInfo.provider;
        this.connectedSince = deviceInfo.connectedSince;
        this.controllable = deviceInfo.controllable;
        this.dataSchema = attributesSchema;
        this.data = attributes;
        this.validatorFactory = validatorFactory;
        this.validator = validatorFactory.create(attributesSchema);
        this.config = config;
        this.eventEmitter = eventEmitter;
        this.logger = logger.child({ name: `${new.target.name}.${deviceInfo.deviceId}` });
        this.state = DeviceState.ready;
        this.warnIfDataInvalid();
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

    public get isControllable(): boolean {
        return this.controllable;
    }

    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    public get getRefreshInterval(): number | undefined {
        return undefined;
    }

    public get getState(): DeviceState {
        return this.state;
    }

    public async refresh(): Promise<void>
    {
        return this.operationQueue.push(async () => this.performRefresh());
    }

    public getDeviceData(): Static<TAttributesSchema> {
        return structuredClone(this.data);
    }

    public on<K extends DeviceEvent>(event: K, listener: (...args: DeviceEventMap<this, TNotifications>[K]) => void): void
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
     * The attributes are applied one by one, in the order of `updateHandlers()`:
     * 1. Not an attribute of the current schema, or read-only → error `invalid`, nothing sent
     * 2. Value doesn't match the current schema → error `invalid`, nothing sent
     * 3. Run its handler (device is busy meanwhile). Throws → error `failed`, otherwise applied
     * 4. Settle (see `settle`), so the next attribute is checked against the schema the device has now
     *
     * Attributes without a handler → error `invalid`. Attributes whose turn comes after a close started → error
     * `failed`, nothing sent.
     * @throws DeviceClosedError if the device is closing or closed when the update's turn comes.
     */
    public async updateDeviceData(update: DeviceUpdate<TAttributesSchema>): Promise<DeviceUpdateResult<Static<TAttributesSchema>>> {
        return this.operationQueue.push(async () => this.performUpdate(update));
    }

    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    protected async doRefresh(): Promise<void> {
        // no-op
    }

    // eslint-disable-next-line @typescript-eslint/class-methods-use-this
    protected async doClose(): Promise<void>
    {
        // no-op
    }

    protected emit<K extends DeviceEvent>(eventName: K, ...args: DropFirst<DeviceEventMap<this, TNotifications>[K]>): boolean
    {
        return this.eventEmitter.emit(eventName, this, ...args);
    }

    /**
     * Switch to `schema` at the end of the current step (handler, refresh or enqueued operation).
     * Call it where the change happens, together with the change of `data`.
     */
    protected setSchema(schema: TAttributesSchema): void {
        if (!this.inStep) {
            this.logger.warn('Schema set outside of a handler, refresh or enqueued operation, it is taken over by the next one');
        }

        this.nextSchema = schema;
    }

    /**
     * Run `operation` in the device's queue, e.g. to store data the device pushed. Not awaitable, so it can be
     * called from anywhere without waiting for itself. Skipped if the device is closing or closed; failures are
     * logged.
     */
    protected enqueue(operation: () => Promise<void> | void): void {
        this.operationQueue.push(async () => this.performEnqueued(operation)).catch((e: unknown) => {
            this.logger.error(`Queued operation failed: ${e instanceof Error ? e.message : String(e)}`, e);
        });
    }

    /**
     * One handler per writable attribute, see `updateDeviceData`. A handler sends the value to the device and
     * stores what the device confirmed. Handlers, `doRefresh` and enqueued operations run in the device's queue,
     * so they must not await `close()` or `refresh()` (they would wait for themselves).
     */
    protected abstract updateHandlers(): GeneratedUpdateHandlers;

    private updateLastRefresh(): void
    {
        this.lastRefresh = new Date();
        this.emit(DeviceEvent.deviceRefreshed);
    }

    private get isClosingOrClosed(): boolean {
        return this.state === DeviceState.closing || this.state === DeviceState.closed;
    }

    private async performRefresh(): Promise<void> {
        if (this.isClosingOrClosed) {
            throw new DeviceClosedError('Cannot refresh device as it is closed or closing');
        }

        try {
            await this.runStep(async () => this.doRefresh());
        } finally {
            // also if it failed, as changes made before the failure are kept
            this.updateLastRefresh();
        }
    }

    private async performEnqueued(operation: () => Promise<void> | void): Promise<void> {
        if (this.isClosingOrClosed) {
            return;
        }

        try {
            await this.runStep(operation);
        } finally {
            // also if it failed, as changes made before the failure are kept
            this.updateLastRefresh();
        }
    }

    private async performUpdate(update: DeviceUpdate<TAttributesSchema>): Promise<DeviceUpdateResult<Static<TAttributesSchema>>> {
        if (this.isClosingOrClosed) {
            throw new DeviceClosedError('Cannot update device as it is closed or closing');
        }

        const values = new Map<string, unknown>(Object.entries(update).filter(([, value]) => value !== undefined));
        const applied: string[] = [];
        const errors: DeviceUpdateError[] = [];
        const previousState = this.state;
        this.state = DeviceState.busy;

        try {
            for (const [key, handler] of Object.entries(this.updateHandlers())) {
                const value = values.get(key);

                if (value === undefined) {
                    continue;
                }

                values.delete(key);

                const path = `/${key}`;

                if (undefined !== this.closePromise) {
                    errors.push({ path, reason: 'failed', message: 'not sent, the device is closing' });
                    continue;
                }

                const invalid = this.checkAttribute(key, value);

                if (invalid.length > 0) {
                    errors.push(...invalid);
                    continue;
                }

                try {
                    await this.runStep(async () => handler(value));
                    applied.push(path);
                } catch (e: unknown) {
                    errors.push({ path, reason: 'failed', message: e instanceof Error ? e.message : String(e) });
                }
            }
        } finally {
            // a close started meanwhile keeps its state
            if (undefined === this.closePromise) {
                this.state = previousState;
            }
        }

        for (const [key, value] of values) {
            const invalid = this.checkAttribute(key, value);

            errors.push(...(invalid.length > 0 ? invalid : [{ path: `/${key}`, reason: 'invalid' as const, message: 'can not be written' }]));
        }

        this.updateLastRefresh();

        return {
            deviceData: this.getDeviceData(),
            applied,
            errors,
        };
    }

    private async performClose(): Promise<void>
    {
        try {
            await this.doClose();
        } finally {
            this.validator.dispose();
            this.state = DeviceState.closed;
            this.emit(DeviceEvent.deviceDisconnected);
        }
    }

    /** Errors of `value` for attribute `key`, checked against the current schema and data. */
    private checkAttribute(key: string, value: unknown): DeviceUpdateError[] {
        const path = `/${key}`;
        const property = Object.hasOwn(this.dataSchema.properties, key) ? this.dataSchema.properties[key] : undefined;

        if (property === undefined) {
            return [{ path, reason: 'invalid', message: 'is not an attribute of the device' }];
        }

        const readOnlyPaths = Device.findReadOnlyPaths(property, value, path);

        if (readOnlyPaths.length > 0) {
            return readOnlyPaths.map(readOnlyPath => ({ path: readOnlyPath, reason: 'invalid', message: 'must not be written (read-only)' }));
        }

        const data: Record<string, unknown> = this.data;

        if (this.validator.validate({ ...data, [key]: Device.deepMerge(data[key], value) })) {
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
     * Runs one step that may change data and schema (handler, refresh, enqueued operation) and settles afterwards,
     * also if the step failed.
     */
    private async runStep(step: () => Promise<void> | void): Promise<void> {
        this.inStep = true;

        try {
            await step();
        } finally {
            this.inStep = false;
            this.settle();
        }
    }

    /**
     * Takes over the schema set by `setSchema` (if it differs by content: compiles it, drops stored values it
     * doesn't know). The data is what the device reported, so it's kept also if it doesn't match the schema,
     * with a warning.
     */
    private settle(): void {
        const schema = this.nextSchema;
        this.nextSchema = undefined;

        if (undefined !== schema && !Value.Equal(schema, this.dataSchema)) {
            try {
                const validator = this.validatorFactory.create(schema);
                this.validator.dispose();
                this.validator = validator;
                this.dataSchema = schema;
                Value.Clean(schema, this.data);
            } catch (e: unknown) {
                this.logger.error(`Could not switch to the new schema, keeping the previous one: ${e instanceof Error ? e.message : String(e)}`, e);
            }
        }

        this.warnIfDataInvalid();
    }

    private warnIfDataInvalid(): void {
        const warning = this.validator.validate(this.data) ? undefined : this.validator.getValidationErrorsAsText();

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
