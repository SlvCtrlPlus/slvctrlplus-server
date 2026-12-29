import { afterAll, assert, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import WebSocketEvent from '../../../src/device/webSocketEvent.js';
import { ButtplugIoServerSimulator } from '../helpers/buttplugIoServerSimulator.js';
import { ActuatorType, SensorType } from 'buttplug';
import { createTestApp, teardownTestApp, waitForNextWsEvent, createWsClient, TestApp } from '../helpers/appHelper.js';
import ButtplugIoWebsocketDeviceProvider from '../../../src/device/protocol/buttplugIo/buttplugIoWebsocketDeviceProvider.js';

const BUTTPLUG_SOURCE_ID = 'd5e6f7a8-5678-4321-abcd-ef1234567894';

function makeButtplugSettings(port: number): object {
    return {
        knownDevices: {},
        deviceSources: {
            [BUTTPLUG_SOURCE_ID]: {
                id: BUTTPLUG_SOURCE_ID,
                type: ButtplugIoWebsocketDeviceProvider.providerName,
                config: {
                    address: `127.0.0.1:${port}`,
                    autoScan: false,
                    useDeviceNameAsId: true,
                },
            },
        },
    };
}

describe('Buttplug.io device lifecycle', () => {
    let app: TestApp;
    let simulator: ButtplugIoServerSimulator;
    let wsEmitSpy: ReturnType<typeof vi.spyOn>;
    let wsClient: ReturnType<typeof ioClient>;

    beforeAll(async () => {
        simulator = new ButtplugIoServerSimulator();
        const simulatorPort = await simulator.start();

        app = await createTestApp(makeButtplugSettings(simulatorPort));

        wsEmitSpy = vi.spyOn(app.websocket, 'emit');

        await simulator.waitForClientReady();

        wsClient = await createWsClient(app.httpServer);
    });

    afterAll(async () => {
        wsClient.disconnect();
        await teardownTestApp(app);
        await simulator.stop();
    });

    beforeEach(async() => {
        simulator.removeAllDevices();
        // devices of the previous test may still be closing, e.g. waiting for a running refresh
        await vi.waitFor(async () => {
            const res = await request(app.httpServer).get('/devices');
            assert.strictEqual(res.body.count, 0);
        });
        wsEmitSpy.mockClear();
    });

    it('new device gets detected', async () => {
        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        simulator.addDevice({
            name: 'MockDevice',
            actuators: [
                { featureDescriptor: 'Vibrator', actuatorType: ActuatorType.Vibrate, stepCount: 20 },
                { featureDescriptor: 'Switch',   actuatorType: ActuatorType.Oscillate, stepCount: 2 },
            ],
            sensors: [{ featureDescriptor: 'Pressure', sensorType: SensorType.Pressure, sensorRange: [0, 100] }],
        });

        const [payload] = await deviceConnected;

        const expectedDevice = {
            provider: ButtplugIoWebsocketDeviceProvider.providerName,
            type: 'buttplugIo',
            attributes: {
                values: {
                    'Vibrate-0': 0,
                    'Oscillate-1': false,
                    'Pressure-0': 0,
                },
                schema: {
                    type: 'object',
                    properties: {
                        'Vibrate-0': { type: 'integer', minimum: 0, maximum: 20 },
                        'Oscillate-1': { type: 'boolean' },
                        'Pressure-0': { type: 'integer', readOnly: true, minimum: 0, maximum: 100 },
                    },
                },
            },
        };

        expect(payload).toMatchObject(expectedDevice);

        // GET /device/:id should also return the same attributes
        const resSingleDevice = await request(app.httpServer).get(`/device/${payload.deviceId}`);
        expect(resSingleDevice.status).toBe(200);
        expect(resSingleDevice.body).toMatchObject(expectedDevice);

        // GET /devices should list the device as well and return the same attributes for it
        const resDeviceList = await request(app.httpServer).get('/devices');
        expect(resDeviceList.status).toBe(200);

        expect(resDeviceList.body.count).toBe(1);
        expect(resDeviceList.body.items[0]).toMatchObject(expectedDevice);
    });

    it('attribute value can be set', async () => {
        simulator.receivedScalarCmds = [];

        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        simulator.addDevice({
            name: 'MockVibe',
            actuators: [{ featureDescriptor: 'Vibrator', actuatorType: ActuatorType.Vibrate, stepCount: 20 }],
        });
        const [payload] = await deviceConnected;

        await request(app.httpServer)
            .patch(`/device/${payload.deviceId}`)
            .send({ 'Vibrate-0': 10 })
            .expect(200);

        expect(simulator.receivedScalarCmds).toHaveLength(1);
        const cmd = simulator.receivedScalarCmds[0];
        expect(cmd?.actuatorType).toBe('Vibrate');
        expect(cmd?.index).toBe(0);
        expect(cmd?.scalar).toBeCloseTo(0.5);

        // via WebSocket event
        simulator.receivedScalarCmds = [];

        // Poll for the resulting scalar command, as that's what this test has to observe.
        // See the equivalent airotic test for the same pattern (there polling the REST endpoint).
        wsClient.emit(WebSocketEvent.deviceUpdateReceived, { deviceId: payload.deviceId, data: { 'Vibrate-0': 5 } });

        await vi.waitFor(() => {
            expect(simulator.receivedScalarCmds).toHaveLength(1);
        }, { timeout: 3000, interval: 50 });

        const wsCmd = simulator.receivedScalarCmds[0];
        expect(wsCmd?.actuatorType).toBe('Vibrate');
        expect(wsCmd?.index).toBe(0);
        expect(wsCmd?.scalar).toBeCloseTo(0.25); // 5 / stepCount(20) = 0.25
    });

    it('device refreshes', async () => {
        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        const deviceIndex = simulator.addDevice({
            name: 'MockSensor2',
            sensors: [{ featureDescriptor: 'Pressure', sensorType: SensorType.Pressure, sensorRange: [0, 100], reading: 42 }],
        });

        const [payloadDeviceConnected] = await deviceConnected;

        assert('deviceId' in payloadDeviceConnected);

        const nextReading = 77;

        // A refresh may already be in flight with the old reading, so wait specifically
        // for the event carrying the new one instead of just the next deviceRefreshed
        const deviceRefreshed = waitForNextWsEvent(
            wsEmitSpy,
            WebSocketEvent.deviceRefreshed,
            5000,
            ([device]) => device.attributes.values['Pressure-0'] === nextReading,
        );
        simulator.setSensorReading(deviceIndex, 0, nextReading);
        const [payloadDeviceRefreshed] = await deviceRefreshed;

        const expectedPayload = { deviceId: payloadDeviceConnected.deviceId, attributes: { values: { 'Pressure-0': nextReading } } };

        expect(payloadDeviceRefreshed).toMatchObject(expectedPayload);

        const res = await request(app.httpServer).get(`/device/${payloadDeviceConnected.deviceId}`);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject(expectedPayload);
    });

    it('device disconnected', async () => {
        const deviceConnected = waitForNextWsEvent(wsEmitSpy, WebSocketEvent.deviceConnected);
        const deviceIndex = simulator.addDevice({
            name: 'MockDevice',
            actuators: [{ featureDescriptor: 'Vibrator', actuatorType: ActuatorType.Vibrate, stepCount: 20 }],
        });

        const [payload] = await deviceConnected;

        const deviceDisconnected = waitForNextWsEvent(
            wsEmitSpy,
            WebSocketEvent.deviceDisconnected,
            undefined,
            ([device]) => device.deviceId === payload.deviceId,
        );
        simulator.removeDevice(deviceIndex);
        const [payloadDeviceDisconnected] = await deviceDisconnected;

        expect(payloadDeviceDisconnected).toMatchObject({ deviceId: payload.deviceId });

        const res = await request(app.httpServer).get('/devices');
        expect(res.status).toBe(200);
        expect(res.body.count).toBe(0);
    });
});
