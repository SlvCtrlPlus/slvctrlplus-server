import { afterAll, assert, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import SlvCtrlPlusSerialDeviceProvider from '../../../src/device/protocol/slvCtrlPlus/slvCtrlPlusSerialDeviceProvider.js';
import WebSocketEvent from '../../../src/device/webSocketEvent.js';
import { SlvCtrlPlusDeviceSimulator } from '../helpers/slvCtrlPlusDeviceSimulator.js';
import { createTestApp, teardownTestApp, waitForNextWsEvent, createWsClient, TestApp } from '../helpers/appHelper.js';

process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? 'silent';

const V1_PORT_PATH     = '/dev/test-slvctrl-v1-0';
const LEGACY_PORT_PATH = '/dev/test-slvctrl-legacy-0';

const SERIAL_SOURCE_ID = 'e6f7a8b9-6789-4321-abcd-ef1234567895';

const serialSettings = {
    knownDevices: {},
    deviceSources: {
        [SERIAL_SOURCE_ID]: {
            id: SERIAL_SOURCE_ID,
            type: SlvCtrlPlusSerialDeviceProvider.providerName,
            config: {},
        },
    },
};

describe('SlvCtrl serial device provider', () => {
    let app: TestApp;
    let wsEmitSpy: ReturnType<typeof vi.spyOn>;
    let wsClient: ReturnType<typeof ioClient>;

    beforeAll(async () => {
        app = await createTestApp(serialSettings);

        wsEmitSpy = vi.spyOn(app.websocket, 'emit');

        wsClient = await createWsClient(app.httpServer);
    });

    afterAll(async () => {
        wsClient.disconnect();
        await teardownTestApp(app);
        app.mockSerialPortFactory.reset();
    });

    beforeEach(async () => {
        // Close all connected devices before destroying the mock binding so their polling
        // timers are stopped and the device-close chain completes cleanly. Without this,
        // stale devices accumulate across test iterations: each one keeps a 100ms polling
        // timer alive and floods the event loop with I/O errors after the binding is torn down.
        await app.container.get('device.manager').reset();
        app.mockSerialPortFactory.reset();
        await app.container.get('device.observer.serial').discoverSerialDevices();
        wsEmitSpy.mockClear();
    });

    it.each([
        { protocol: 'legacy', deviceType: 'testDeviceLegacy' },
        { protocol: 'v1',  deviceType: 'testDeviceV1' },
    ] as const)('new $protocol device gets detected', async ({ protocol, deviceType }) => {
        const portPath = protocol === 'v1' ? V1_PORT_PATH : LEGACY_PORT_PATH;
        const simulator = new SlvCtrlPlusDeviceSimulator({ protocol, deviceType });
        app.mockSerialPortFactory.attachDevice(portPath, simulator);

        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);

        await app.container.get('device.observer.serial').discoverSerialDevices();

        const [payload] = await deviceConnected;
        
        const expectedDeviceObject = {
            provider: SlvCtrlPlusSerialDeviceProvider.providerName,
            type: 'slvCtrlPlus',
            attributes: {
                schema: {
                    type: 'object',
                    properties: {
                        connected: { type: 'boolean', readOnly: true },
                        enabled: { type: 'boolean' },
                        counter: { type: 'integer', readOnly: true },
                        level: { type: 'integer' },
                        temperature: { type: 'number', readOnly: true },
                        gain: { type: 'number' },
                        label: { type: 'string', readOnly: true },
                        mode: { type: 'string' },
                        intensity: { type: 'integer', minimum: 0, maximum: 100 },
                        preset: { type: 'string' },
                        channel: { type: (protocol === 'legacy') ? 'string' : 'integer' },
                    },
                },
            },
            deviceModel: deviceType,
            fwVersion: 1,
        };

        expect(payload).toMatchObject(expectedDeviceObject);

        // GET /device/:id should also return the same attributes
        const resSingleDevice = await request(app.httpServer).get(`/device/${payload.deviceId}`);
        expect(resSingleDevice.status).toBe(200);
        expect(resSingleDevice.body).toMatchObject(expectedDeviceObject);

        // GET /devices should list the device as well and return the same attributes for it
        const resDeviceList = await request(app.httpServer).get('/devices');
        expect(resDeviceList.status).toBe(200);

        expect(resDeviceList.body.count).toBe(1);
        expect(resDeviceList.body.items[0]).toMatchObject(expectedDeviceObject);
    });

    it.each([
        { protocol: 'legacy', deviceType: 'testDeviceLegacy' },
        { protocol: 'v1',  deviceType: 'testDeviceV1' },
    ] as const)('$protocol attribute value can be set', async ({ protocol, deviceType }) => {
        const portPath = protocol === 'v1' ? V1_PORT_PATH : LEGACY_PORT_PATH;
        const simulator = new SlvCtrlPlusDeviceSimulator({ protocol, deviceType });
        app.mockSerialPortFactory.attachDevice(portPath, simulator);

        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        await app.container.get('device.observer.serial').discoverSerialDevices();
        const [payload] = await deviceConnected;

        const deviceId = payload.deviceId;

        // Set attribute value via REST API
        await request(app.httpServer)
            .patch(`/device/${deviceId}`)
            .send({ level: 7 })
            .expect(200);

        expect(simulator.getValue('level')).toBe('7');

        const resAfterPatch = await request(app.httpServer).get(`/device/${deviceId}`);
        expect(resAfterPatch.status).toBe(200);
        expect(resAfterPatch.body.attributes.values.level).toBe(7);

        // Set attribute value via Websocket
        const deviceRefreshed = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceRefreshed, 5000, ([p]) => {
            return p.deviceId === deviceId && p.attributes?.values.level === 9;
        });

        wsClient.emit(WebSocketEvent.deviceUpdateReceived, { deviceId, data: { level: 9 } });
        await deviceRefreshed;

        expect(simulator.getValue('level')).toBe('9');
    });

    it.each([
        { protocol: 'legacy', deviceType: 'testDeviceLegacy' },
        { protocol: 'v1',  deviceType: 'testDeviceV1' },
    ] as const)('$protocol device refreshes', async ({ protocol, deviceType }) => {
        const portPath = protocol === 'v1' ? V1_PORT_PATH : LEGACY_PORT_PATH;
        const simulator = new SlvCtrlPlusDeviceSimulator({ protocol, deviceType });
        app.mockSerialPortFactory.attachDevice(portPath, simulator);

        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        await app.container.get('device.observer.serial').discoverSerialDevices();
        const [payload] = await deviceConnected;

        const deviceId = payload.deviceId;

        const deviceRefreshed = waitForNextWsEvent(
            wsEmitSpy,
            WebSocketEvent.deviceRefreshed,
            5000,
            ([p]) => p.deviceId === deviceId
                && p.attributes?.values.level === 8
                && p.attributes?.values.enabled === true,
        );

        simulator.setValue('level', '8');
        simulator.setValue('enabled', '1');

        const [refreshPayload] = await deviceRefreshed;

        const expectedPayload = {
            deviceId,
            attributes: {
                values: {
                    level: 8,
                    enabled: true,
                },
            },
        };

        expect(refreshPayload).toMatchObject(expectedPayload);

        const res = await request(app.httpServer).get(`/device/${deviceId}`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject(expectedPayload);
    });

    it.each([
        { protocol: 'legacy', deviceType: 'testDeviceLegacy' },
        { protocol: 'v1',  deviceType: 'testDeviceV1' },
    ] as const)('$protocol device disconnected', async ({ protocol, deviceType }) => {
        const portPath = protocol === 'v1' ? V1_PORT_PATH : LEGACY_PORT_PATH;
        const simulator = new SlvCtrlPlusDeviceSimulator({ protocol, deviceType });
        app.mockSerialPortFactory.attachDevice(portPath, simulator);

        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        await app.container.get('device.observer.serial').discoverSerialDevices();
        const [payload] = await deviceConnected;

        const deviceId = payload.deviceId;

        // Get device by its specific ID to avoid ambiguity with stale devices
        const device = app.container.get('device.manager').getConnectedDevice(deviceId);
        assert(device !== null);

        // Closing the MockPortBinding via simulator.disconnect() does not propagate a 'close' event
        // to the SerialPortStream reliably. Call device.close() directly instead, which is the
        // correct way to trigger the device lifecycle events (same as a real port close).
        const deviceDisconnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceDisconnected);
        await device.close();
        const [disconnectPayload] = await deviceDisconnected;

        expect(disconnectPayload).toMatchObject({ deviceId });

        // The specific device must no longer appear in the device list
        const res = await request(app.httpServer).get('/devices');
        expect(res.status).toBe(200);
        expect(res.body.items.length).toBe(0);
    });
});
