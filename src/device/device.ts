import { Exclude, Expose } from 'class-transformer';
import DeviceState from './deviceState.js';
import type { AnyDeviceConfig, NoDeviceConfig } from './deviceConfig.js';
import type { EventEmitter } from 'events';
import type { DeviceId } from './deviceId.js';
import type { JsonObject } from '../types.js';
import type { DropFirst } from '../types.js';
import type Logger from '../logging/Logger.js';
import { TypeGuard } from '@sinclair/typebox';
import type { Static, TObject, TProperties, TReadonly, TSchema, TUnion } from '@sinclair/typebox';
import type JsonSchemaValidatorFactory from '../schemaValidation/JsonSchemaValidatorFactory.js';
import type JsonSchemaValidator from '../schemaValidation/JsonSchemaValidator.js';
import DeviceDataValidationError from './deviceDataValidationError.js';
import { SequentialTaskQueue } from '@timesplinter/sequential-task-queue';

/** Flat key→value map for device attribute state. */
export type DeviceAttributeValues = Record<string, unknown>;

/** Attribute schema of a device: an object schema, or a union of object schemas (e.g. discriminated state branches). */
export type DeviceSchema = TObject | TUnion<TObject[]>;

type ReadOnlyKeys<P extends TProperties> = { [K in keyof P]-?: P[K] extends TReadonly<TSchema> ? K : never }[keyof P];

type WritableKeys<P extends TProperties> = Exclude<keyof P, ReadOnlyKeys<P>>;

type Writable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Recursive deep-partial type for attribute updates sent by clients, derived from the attribute schema.
 * Read-only attributes (see `readOnlyProperty`) are excluded.
 * Distributive over union schemas (handles discriminated state branches).
 * Non-object schemas map to their static type; only object keys become optional.
 */
export type DeviceDataUpdate<T extends TSchema> = T extends TUnion<infer B>
    ? DeviceDataUpdate<B[number]>
    : T extends TObject<infer P>
        ? { [K in WritableKeys<P>]?: DeviceDataUpdate<P[K]> } & { [K in ReadOnlyKeys<P>]?: never }
        : Static<T>;

/** Like `DeviceDataUpdate`, but including read-only attributes. For updates a device makes to its own state. */
export type DeviceDataPatch<T extends TSchema> = T extends TUnion<infer B>
    ? DeviceDataPatch<B[number]>
    : T extends TObject<infer P>
        ? { [K in keyof P]?: DeviceDataPatch<P[K]> }
        : Static<T>;

export type DeviceData = DeviceDataUpdate<TObject>;

type UpdateKeys<U> = U extends unknown ? keyof U : never;

type UpdateValue<U, K extends PropertyKey> = U extends unknown ? (K extends keyof U ? Exclude<U[K], undefined> : never) : never;

/**
 * One handler per writable top-level attribute (across all branches of a union schema).
 * Handlers run in object order, see `applyDeviceDataHandlers`.
 */
export type DeviceDataHandlers<TAttributesSchema extends DeviceSchema> = UpdateHandlers<DeviceDataUpdate<TAttributesSchema>>;

// Read-only keys are typed `never` in updates and get no handler.
type UpdateHandlers<U> = {
    [K in UpdateKeys<U> as [UpdateValue<U, K>] extends [never] ? never : K]-?: (value: UpdateValue<U, K>) => Promise<void>;
};

export type DeviceDataApplyError = { path: string, message: string };

/** The value passed to a handler has already been validated against the schema, so `unknown` is safe here. */
const isDataHandler = (handler: unknown): handler is (value: unknown) => Promise<void> => typeof handler === 'function';

/**
 * Runs the handler of every attribute present in `update`, in handler object order.
 * A failing handler doesn't stop the others; its error is collected with the attribute's path.
 */
export const applyDeviceDataHandlers = async <TUpdate extends object>(
    update: TUpdate,
    handlers: UpdateHandlers<TUpdate>,
): Promise<DeviceDataApplyError[]> => {
    const values = new Map<string, unknown>(Object.entries(update));
    const errors: DeviceDataApplyError[] = [];

    for (const [key, handler] of Object.entries<unknown>(handlers)) {
        const value = values.get(key);

        if (value === undefined || !isDataHandler(handler)) {
            continue;
        }

        try {
            await handler(value);
        } catch (e: unknown) {
            errors.push({ path: `/${key}`, message: e instanceof Error ? e.message : String(e) });
        }
    }

    return errors;
};

export type DeviceDataUpdateResult<T extends DeviceAttributeValues = DeviceAttributeValues> = {
    deviceData: T;
    errors: DeviceDataApplyError[];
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

export type WithUntypedData<D extends AnyDevice> = Omit<D, 'updateDeviceData'> & {
    // Method syntax: this is the AnyDevice type-erasure boundary, and needs to structurally accept
    // any concrete device's narrower updateDeviceData. Property syntax would check
    // parameters contravariantly and break that (see AiroticDevice/Zc95Device/etc. assignability).
    // eslint-disable-next-line @typescript-eslint/method-signature-style
    updateDeviceData(update: DeviceData): Promise<DeviceDataUpdateResult>;
};

export type AnyDevice = WithUntypedData<Device>;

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

    /** Flat key→value map of current attribute state. */
    @Expose({ name: 'attributes' })
    protected data: Writable<Static<TAttributesSchema>>;

    @Expose()
    protected readonly config: TConfig;

    protected readonly logger: Logger;

    private readonly validatorFactory: JsonSchemaValidatorFactory;

    private validator: JsonSchemaValidator<TAttributesSchema>;

    private closePromise?: Promise<void>;

    /** Runs updates, refreshes and the close of this device one after the other. */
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
     * Apply a partial attribute update (template method). Updates are queued and run one after the other,
     * each one validated against the data left by the previous one.
     *
     * 1. Get the schema the device data will have after the update via `schemaFor(update)`
     * 2. Reject writes to read-only attributes
     * 3. Deep-merge the update onto `candidateBase(update)`
     * 4. Validate the candidate against the schema of step 1 (ajv, x-keywords active)
     * 5. If invalid → throw `DeviceDataValidationError` (zero device messages sent)
     * 6. If valid → delegate to `applyDeviceData` for ordered side-effects (device is busy meanwhile)
     * 7. Return result envelope
     * @throws DeviceDataValidationError if the update writes read-only attributes or the merged candidate fails schema validation.
     * @throws Error if the device is closing or closed when the update's turn comes.
     */
    public async updateDeviceData(update: DeviceDataUpdate<TAttributesSchema>): Promise<DeviceDataUpdateResult<Static<TAttributesSchema>>> {
        return this.operationQueue.push(async () => this.performUpdate(update));
    }

    /**
     * The schema the device data will have after `update` is applied; the update is validated against it.
     * Default: the current schema. Override for devices whose schema depends on their data (e.g. a mode).
     * The update is not validated yet. May query the device, but must not change it.
     * `applyDeviceData` still has to switch to the new schema via `updateAttributesSchema`, once the change succeeded
     * on the device. Switching to the very schema returned here reuses its compiled schema.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    protected async schemaFor(update: DeviceDataUpdate<TAttributesSchema>): Promise<TAttributesSchema> {
        return Promise.resolve(this.dataSchema);
    }

    /**
     * The stored data the update is merged onto for validation. Called after `schemaFor(update)`.
     * Default: the current data. Override to leave out stored values the schema after the update
     * doesn't have, or to add values it requires (e.g. when a mode changes).
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    protected candidateBase(update: DeviceDataUpdate<TAttributesSchema>): Static<TAttributesSchema> {
        return structuredClone(this.data);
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
     * Update the attributes schema and recompile the validator.
     * Devices should call this instead of setting `attributesSchema` directly.
     */
    protected updateAttributesSchema(schema: TAttributesSchema): void {
        this.validator.dispose();
        this.dataSchema = schema;
        this.validator = this.validatorFactory.create(schema);
    }

    protected updateLastRefresh(): void
    {
        this.lastRefresh = new Date();
        this.emit(DeviceEvent.deviceRefreshed);
    }

    /**
     * Apply the validated update to the device (ordered side-effects, protocol messages).
     * Called only after the merged candidate has passed schema validation.
     * Implementations should collect per-group errors rather than throwing.
     */
    protected abstract applyDeviceData(update: DeviceDataUpdate<TAttributesSchema>): Promise<DeviceDataApplyError[]>;

    private async performRefresh(): Promise<void> {
        if (this.state === DeviceState.closed || this.state === DeviceState.closing) {
            throw new Error('Cannot refresh device as it is closed or closing');
        }

        await this.doRefresh();

        this.updateLastRefresh();
    }

    private async performUpdate(update: DeviceDataUpdate<TAttributesSchema>): Promise<DeviceDataUpdateResult<Static<TAttributesSchema>>> {
        if (this.state === DeviceState.closed || this.state === DeviceState.closing) {
            throw new Error('Cannot update device as it is closed or closing');
        }

        const schema = await this.schemaFor(update);
        const readOnlyPaths = Device.findReadOnlyPaths(schema, update, '');

        if (readOnlyPaths.length > 0) {
            throw new DeviceDataValidationError(
                `Attribute update failed validation: ${readOnlyPaths.join(', ')} ${readOnlyPaths.length > 1 ? 'are' : 'is'} read-only`,
                readOnlyPaths.map((path): DeviceDataApplyError => ({ path, message: 'must not be written (read-only)' })),
            );
        }

        const validator = schema === this.dataSchema ? this.validator : this.validatorFactory.create(schema);

        try {
            const candidate = Device.deepMerge(this.candidateBase(update), update);

            if (!validator.validate(candidate)) {
                const validationErrors = validator.getValidationErrors();

                throw new DeviceDataValidationError(
                    `Attribute update failed validation: ${validationErrors.map(e => e.message).join(', ')}`,
                    validationErrors.map((err): DeviceDataApplyError => ({
                        path: err.instancePath || '/',
                        message: err.message ?? 'validation failed',
                    })),
                );
            }

            const previousState = this.state;
            this.state = DeviceState.busy;
            let errors: DeviceDataApplyError[];

            try {
                errors = await this.applyDeviceData(update);
            } finally {
                // a close started meanwhile keeps its state
                if (undefined === this.closePromise) {
                    this.state = previousState;
                }
            }

            this.updateLastRefresh();

            return {
                deviceData: this.getDeviceData(),
                errors,
            };
        } finally {
            // kept if `applyDeviceData` switched to the schema, as its validator shares the compiled schema
            if (validator !== this.validator && schema !== this.dataSchema) {
                validator.dispose();
            }
        }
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

    /**
     * Collects the JSON pointer paths of all keys in `update` that the schema marks `readOnly`.
     * For union schemas a key counts as read-only if any branch declares it read-only.
     */
    private static findReadOnlyPaths(schema: TSchema, update: unknown, basePath: string): string[] {
        if (typeof update !== 'object' || update === null || Array.isArray(update)) {
            return [];
        }

        const branches = TypeGuard.IsUnion(schema) ? schema.anyOf : [schema];
        const paths = new Set<string>();

        for (const [key, value] of Object.entries(update)) {
            if (value === undefined) {
                continue;
            }

            const path = `${basePath}/${key}`;

            for (const branch of branches) {
                const property = TypeGuard.IsObject(branch) ? branch.properties[key] : undefined;

                if (property === undefined) {
                    continue;
                }

                if (property.readOnly === true) {
                    paths.add(path);
                } else {
                    for (const nestedPath of Device.findReadOnlyPaths(property, value, path)) {
                        paths.add(nestedPath);
                    }
                }
            }
        }

        return [...paths];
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
                result[key] = Device.deepMerge(result[key], sourceVal);
            }
        }

        return result;
    }
}
