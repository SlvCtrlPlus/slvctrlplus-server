import type { Static, TObject } from '@sinclair/typebox';
import type JsonSchemaValidatorFactory from '../../../schemaValidation/JsonSchemaValidatorFactory.js';
import type KnownDevice from '../../../settings/knownDevice.js';
import type Logger from '../../../logging/Logger.js';
import type VirtualDeviceFactory from './virtualDeviceFactory.js';
import type Device from '../../device.js';
import type { AnyDeviceLogic } from '../../logic/deviceLogic.js';
import type DeviceFactory from '../../deviceFactory.js';
import { JSON_INDENTION_SPACES } from '../../../util/numbers.js';
import { logError } from '../../../util/error.js';

type CreateLogic = (config: unknown, logger: Logger) => AnyDeviceLogic;

export default class GenericVirtualDeviceFactory implements VirtualDeviceFactory {
    private readonly deviceFactory: DeviceFactory;

    private readonly jsonSchemaValidatorFactory: JsonSchemaValidatorFactory;

    private readonly logger: Logger;

    /** By the type of the known device, e.g. `tts`. */
    private readonly logics = new Map<string, CreateLogic>();

    public constructor(
        deviceFactory: DeviceFactory,
        jsonSchemaValidatorFactory: JsonSchemaValidatorFactory,
        logger: Logger,
    ) {
        this.deviceFactory = deviceFactory;
        this.jsonSchemaValidatorFactory = jsonSchemaValidatorFactory;
        this.logger = logger;
    }

    /** @param type the type of the known devices `createLogic` is for, e.g. `tts` */
    public addLogic<TConfigSchema extends TObject>(
        type: string,
        configSchema: TConfigSchema,
        createLogic: (config: Static<TConfigSchema>, logger: Logger) => AnyDeviceLogic,
    ): this {
        this.logics.set(type, (config, logger) => createLogic(this.validateConfig(configSchema, config), logger));

        return this;
    }

    public async create(knownDevice: KnownDevice, provider: string): Promise<Device> {
        const createLogic = this.logics.get(knownDevice.type);

        if (undefined === createLogic) {
            throw new Error(`Unknown virtual device type '${knownDevice.type}'`);
        }

        const logic = createLogic(knownDevice.config, this.logger.child({ name: `${knownDevice.type}.${knownDevice.id}` }));

        try {
            if (!await logic.probe()) {
                throw new Error(`Virtual device '${knownDevice.name}' could not be started`);
            }

            return this.deviceFactory.create(knownDevice, provider, logic);
        } catch (e: unknown) {
            await logic.close().catch((closeError: unknown) => logError(this.logger, `Could not close virtual device '${knownDevice.name}'`, closeError));

            throw e;
        }
    }

    private validateConfig<TConfigSchema extends TObject>(configSchema: TConfigSchema, config: unknown): Static<TConfigSchema> {
        const validator = this.jsonSchemaValidatorFactory.create(configSchema);

        try {
            if (!validator.validate(config)) {
                const validationErrors = validator.getValidationErrors();
                throw new Error(`Config for device is not valid: ${JSON.stringify(validationErrors, null, JSON_INDENTION_SPACES)}`);
            }

            return config;
        } finally {
            validator.dispose();
        }
    }
}
