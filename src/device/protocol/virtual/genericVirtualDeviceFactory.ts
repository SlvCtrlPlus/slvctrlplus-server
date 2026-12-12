import type { Static, TObject } from '@sinclair/typebox';
import type { AnyVirtualDeviceLogic, ExtractConfig } from './virtualDeviceLogic.js';
import type DateFactory from '../../../factory/dateFactory.js';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';
import type KnownDevice from '../../../settings/knownDevice.js';
import type { AnyVirtualDevice } from './virtualDevice.js';
import VirtualDevice from './virtualDevice.js';
import type VirtualDeviceFactory from './virtualDeviceFactory.js';
import type VirtualDeviceLogicFactory from './virtualDeviceLogicFactory.js';
import type Logger from '../../../logging/Logger.js';
import type EventEmitterFactory from '../../../factory/eventEmitterFactory.js';
import { JSON_INDENTION_SPACES } from '../../../util/numbers.js';
import { logError } from '../../../util/error.js';
import { normalizeError } from '../../../util/typeUtils.js';

type LogicFactoryAndConfigTuple<TLogic extends AnyVirtualDeviceLogic, TConfigSchema extends TObject> = {
    deviceLogicFactory: VirtualDeviceLogicFactory<TLogic>;
    deviceConfigSchema: TConfigSchema & (
        Static<TConfigSchema> extends ExtractConfig<TLogic>
            ? ExtractConfig<TLogic> extends Static<TConfigSchema>
                ? unknown
                : never
            : never
        );
};

export default class GenericVirtualDeviceFactory implements VirtualDeviceFactory {
    private readonly dateFactory: DateFactory;

    private readonly eventEmitterFactory: EventEmitterFactory;

    private readonly jsonSchemaValidatorFactory: JsonSchemaValidatorFactory;

    private readonly logicFactories = new Map<string, LogicFactoryAndConfigTuple<AnyVirtualDeviceLogic, TObject>>();

    private readonly logger: Logger;

    public constructor(
        dateFactory: DateFactory,
        eventemitterFactory: EventEmitterFactory,
        jsonSchemaValidatorFactory: JsonSchemaValidatorFactory,
        logger: Logger,
    ) {
        this.dateFactory = dateFactory;
        this.eventEmitterFactory = eventemitterFactory;
        this.jsonSchemaValidatorFactory = jsonSchemaValidatorFactory;
        this.logger = logger;
    }

    public addLogicFactory<
        TLogic extends AnyVirtualDeviceLogic,
        TConfigSchema extends TObject,
    >(
        virtualDeviceLogicFactory: LogicFactoryAndConfigTuple<TLogic, TConfigSchema>['deviceLogicFactory'],
        deviceConfigSchema: LogicFactoryAndConfigTuple<TLogic, TConfigSchema>['deviceConfigSchema'],
    ): this {
        this.logicFactories.set(virtualDeviceLogicFactory.forDeviceType(), {
            deviceLogicFactory: virtualDeviceLogicFactory,
            deviceConfigSchema,
        });

        return this;
    }

    public async create(knownDevice: KnownDevice, provider: string): Promise<AnyVirtualDevice> {
        const factoryName = `${GenericVirtualDeviceFactory.capitalizeFirstLetter(knownDevice.type)}VirtualDeviceLogic`;
        const factory = this.logicFactories.get(factoryName);

        if (undefined === factory) {
            throw new Error(`Could not find a factory for virtual device logic '${factoryName}'`);
        }

        const jsonSchemaValidator = this.jsonSchemaValidatorFactory.create(factory.deviceConfigSchema);
        const isConfigValid = jsonSchemaValidator.validate(knownDevice.config);

        if (!isConfigValid) {
            const validationErrors = jsonSchemaValidator.getValidationErrors();
            throw new Error(`Config for device is not valid: ${JSON.stringify(validationErrors, null, JSON_INDENTION_SPACES)}`);
        }

        const deviceLogic = factory.deviceLogicFactory.create(knownDevice.config);
        let openError: Error | undefined;

        try {
            await deviceLogic.open();
        } catch (e: unknown) {
            // the device is created anyway and shows the error, like a device whose logic fails later on
            openError = normalizeError(e);
            logError(this.logger, `Could not open the logic of virtual device ${knownDevice.id}`, e);
        }

        try {
            return new VirtualDevice(
                {
                    deviceId: knownDevice.id,
                    deviceName: knownDevice.name,
                    provider: provider,
                    connectedSince: this.dateFactory.now(),
                    controllable: false,
                },
                '1.0.0',
                knownDevice.type,
                knownDevice.config,
                deviceLogic,
                this.jsonSchemaValidatorFactory,
                this.eventEmitterFactory.create(),
                this.logger,
                openError,
            );
        } catch (e: unknown) {
            // the construction error is the one to report
            await deviceLogic.close().catch((closeError: unknown) => {
                logError(this.logger, 'Could not close the virtual device logic', closeError);
            });
            throw e;
        }
    }

    private static capitalizeFirstLetter(str: string): string {
        if (!str) return '';
        return str.charAt(0).toUpperCase() + str.slice(1);
    }
}
