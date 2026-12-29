import type { Pimple, ServiceProvider } from '@timesplinter/pimple';
import DeviceManager from '../device/deviceManager.js';
import type { Config } from 'unique-names-generator';
import { adjectives } from 'unique-names-generator';
import DeviceNameGenerator from '../device/deviceNameGenerator.js';
import { starWarsNouns } from '../util/dictionary.js';
import GenericDeviceUpdater from '../device/genericDeviceUpdater.js';
import SerialDeviceTransportFactory from '../device/transport/serialDeviceTransportFactory.js';
import DeviceProviderManager from '../device/provider/deviceProviderManager.js';
import type { AnyDeviceProvider } from '../device/provider/deviceProvider.js';
import SlvCtrlPlusSerialDeviceProvider from '../device/protocol/slvCtrlPlus/slvCtrlPlusSerialDeviceProvider.js';
import ButtplugIoWebsocketDeviceProvider from '../device/protocol/buttplugIo/buttplugIoWebsocketDeviceProvider.js';
import ButtplugIoWebsocketDeviceProviderFactory
    from '../device/protocol/buttplugIo/buttplugIoWebsocketDeviceProviderFactory.js';
import type ServiceMap from '../serviceMap.js';
import VirtualDeviceProvider from '../device/protocol/virtual/virtualDeviceProvider.js';
import VirtualDeviceProviderFactory from '../device/protocol/virtual/virtualDeviceProviderFactory.js';
import GenericVirtualDeviceFactory from '../device/protocol/virtual/genericVirtualDeviceFactory.js';
import DisplayVirtualDeviceLogic from '../device/protocol/virtual/display/displayVirtualDeviceLogic.js';
import RandomGeneratorVirtualDeviceLogic
    from '../device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceLogic.js';
import TtsVirtualDeviceLogic from '../device/protocol/virtual/audio/ttsVirtualDeviceLogic.js';
import Zc95SerialDeviceProvider from '../device/protocol/zc95/zc95SerialDeviceProvider.js';
import SerialPortObserver from '../device/transport/serialPortObserver.js';
import PiperVirtualDeviceLogic from '../device/protocol/virtual/audio/piperVirtualDeviceLogic.js';
import { piperVirtualDeviceConfigSchema } from '../device/protocol/virtual/audio/piperVirtualDeviceConfig.js';
import { noDeviceConfigSchema } from '../device/deviceConfig.js';
import {
    randomGeneratorVirtualDeviceConfigSchema,
} from '../device/protocol/virtual/randomGenerator/randomGeneratorVirtualDeviceConfig.js';
import { ttsVirtualDeviceConfigSchema } from '../device/protocol/virtual/audio/ttsVirtualDeviceConfig.js';
import GenericDeviceProviderFactory from '../device/provider/genericDeviceProviderFactory.js';
import EStim2bSerialDeviceProvider from '../device/protocol/estim2b/estim2bSerialDeviceProvider.js';
import BleObserver from '../device/transport/bleObserver.js';
import AiroticDeviceProvider from '../device/protocol/airotic/airoticDeviceProvider.js';
import DeviceFactory from '../device/deviceFactory.js';
import type DeviceProviderFactory from '../device/provider/deviceProviderFactory.js';
import KnownDeviceRegistry from '../device/knownDeviceRegistry.js';

export default class DeviceServiceProvider implements ServiceProvider<ServiceMap> {
    public register(container: Pimple<ServiceMap>): void {
        container.set(
            'device.serial.transport.factory',
            () => new SerialDeviceTransportFactory(),
        );

        container.set(
            'device.provider.factory.slvCtrlPlusSerial',
            () => new GenericDeviceProviderFactory(
                SlvCtrlPlusSerialDeviceProvider,
                container.get('device.manager'),
                container.get('factory.serialPort'),
                container.get('device.observer.serial'),
                container.get('device.factory'),
                container.get('device.knownDeviceRegistry'),
                container.get('device.serial.transport.factory'),
                container.get('logger.default'),
            ),
        );

        container.set(
            'device.provider.factory.buttplugIoWebsocket',
            () => new ButtplugIoWebsocketDeviceProviderFactory(
                container.get('device.manager'),
                container.get('device.factory'),
                container.get('device.knownDeviceRegistry'),
                container.get('factory.eventEmitter'),
                container.get('logger.default'),
            ),
        );

        container.set('device.manager', (): DeviceManager => new DeviceManager(
            container.get('factory.eventEmitter').create(),
            container.get('settings.manager'),
            container.get('logger.default'),
        ));

        container.set('device.uniqueNameGenerator', () => {
            const config: Config = {
                dictionaries: [adjectives, starWarsNouns],
                length: 2,
                separator: ' ',
                style: 'capital',
            };

            return new DeviceNameGenerator(config);
        });

        container.set('device.knownDeviceRegistry', () => new KnownDeviceRegistry(
            container.get('settings'),
            container.get('device.uniqueNameGenerator'),
            container.get('logger.default'),
        ));

        container.set('device.factory', () => new DeviceFactory(
            container.get('factory.date'),
            container.get('factory.eventEmitter'),
            container.get('factory.validator.schema.json'),
            container.get('logger.default'),
        ));

        container.set('device.provider.factory.virtual', () => new VirtualDeviceProviderFactory(
            container.get('device.manager'),
            container.get('device.virtual.factory'),
            container.get('settings.manager'),
            container.get('logger.default'),
        ));

        container.set('device.virtual.factory', () => {
            return new GenericVirtualDeviceFactory(
                container.get('device.factory'),
                container.get('factory.validator.schema.json'),
                container.get('logger.default'),
            )
                .addLogic('randomGenerator', randomGeneratorVirtualDeviceConfigSchema, config =>
                    new RandomGeneratorVirtualDeviceLogic(config, container.get('factory.eventEmitter').create()))
                .addLogic('display', noDeviceConfigSchema, () => new DisplayVirtualDeviceLogic())
                .addLogic('tts', ttsVirtualDeviceConfigSchema, (config, logger) => new TtsVirtualDeviceLogic(config, logger))
                .addLogic('piper', piperVirtualDeviceConfigSchema, async (config, logger) => PiperVirtualDeviceLogic.create(config, logger));
        });

        container.set('device.updater', () => {
            const logger = container.get('logger.default');

            return new GenericDeviceUpdater(logger);
        });

        container.set('device.provider.manager', (): DeviceProviderManager => new DeviceProviderManager(
            new Map<string, DeviceProviderFactory<AnyDeviceProvider>>([
                [
                    SlvCtrlPlusSerialDeviceProvider.providerName,
                    container.get('device.provider.factory.slvCtrlPlusSerial'),
                ],
                [
                    ButtplugIoWebsocketDeviceProvider.providerName,
                    container.get('device.provider.factory.buttplugIoWebsocket'),
                ],
                [
                    VirtualDeviceProvider.providerName,
                    container.get('device.provider.factory.virtual'),
                ],
                [
                    Zc95SerialDeviceProvider.providerName,
                    container.get('device.provider.factory.zc95Serial'),
                ],
                [
                    EStim2bSerialDeviceProvider.providerName,
                    container.get('device.provider.factory.estim2bSerial'),
                ],
                [
                    AiroticDeviceProvider.providerName,
                    container.get('device.provider.factory.airotic'),
                ],
            ]),
            container.get('logger.default'),
        ));

        container.set('device.provider.factory.zc95Serial', () => new GenericDeviceProviderFactory(
            Zc95SerialDeviceProvider,
            container.get('device.manager'),
            container.get('factory.serialPort'),
            container.get('device.observer.serial'),
            container.get('device.serial.transport.factory'),
            container.get('device.factory'),
            container.get('device.knownDeviceRegistry'),
            container.get('factory.validator.schema.json'),
            container.get('factory.eventEmitter'),
            container.get('logger.default'),
        ));

        container.set('device.provider.factory.estim2bSerial', () => new GenericDeviceProviderFactory(
            EStim2bSerialDeviceProvider,
            container.get('device.manager'),
            container.get('factory.serialPort'),
            container.get('device.observer.serial'),
            container.get('device.serial.transport.factory'),
            container.get('device.factory'),
            container.get('device.knownDeviceRegistry'),
            container.get('logger.default'),
        ));

        container.set('device.provider.factory.airotic', () => new GenericDeviceProviderFactory(
            AiroticDeviceProvider,
            container.get('device.manager'),
            container.get('device.observer.ble'),
            container.get('device.factory'),
            container.get('device.knownDeviceRegistry'),
            container.get('factory.eventEmitter'),
            container.get('logger.default'),
        ));

        container.set('device.observer.serial', () => new SerialPortObserver(
            container.get('device.manager'),
            container.get('logger.default'),
        ));

        container.set('device.observer.ble', () => new BleObserver(
            container.get('device.manager'),
            container.get('logger.default'),
        ));
    }
}
