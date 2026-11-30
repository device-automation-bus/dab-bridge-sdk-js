/**
 * MQTT integration tests: run the bridge in process against a real broker,
 * onboard a test device through add-device and send DAB requests to it.
 *
 * Run with `npm run test:integration`. The broker comes from DAB_BROKER_URI,
 * e.g. the mosquitto of a target board (mqtt://<board-ip>:1883), and defaults
 * to mqtt://localhost:1883. Bridge and Device IDs are random per run, and the
 * retained messages are cleared in teardown, so a shared broker can be used.
 */
import { jest } from "@jest/globals";
import mqtt from "async-mqtt";
import { readFileSync } from "fs";
import { v4 as uuidv4 } from "uuid";
import { DabDeviceInterface } from "../../src/interface/dab_device_interface.js";

const BROKER_URI = process.env.DAB_BROKER_URI || "mqtt://localhost:1883";
const TIMEOUT_MS = 5000;
const DEVICE_IP = "192.0.2.10";

class TestDevice extends DabDeviceInterface {
    constructor(dabDeviceId, deviceIP) {
        super(dabDeviceId);
        this.deviceIP = deviceIP;
    }

    static async isCompatible(deviceIP) {
        return deviceIP !== "192.0.2.99";
    }

    discovery = async () => this.dabResponse(200, {deviceId: this.dabDeviceID, ip: this.deviceIP});
    listApps = async () => this.dabResponse(200, {applications: [{appId: "netflix"}]});
    launchApp = async () => {
        throw new Error("launch failed");
    };
    installApp = async () => this.dabResponse(408, "Install did not complete within the timeout");
    setSystemSettings = async (data) => this.dabResponse(200, data);
}

jest.unstable_mockModule("../../src/partner/partner_dab_device.js", () => ({PartnerDabDevice: TestDevice}));
const {DabBridge} = await import("../../src/bridge.js");
const {connect} = await import("../../src/lib/mqtt_client/client.js");

describe("DAB bridge over MQTT", () => {
    const bridgeId = `it-bridge-${uuidv4()}`;
    const deviceId = `it-device-${uuidv4()}`;
    let bridge;
    let bridgeClient;
    let deviceClient;
    let raw;

    const bridgeRequest = (operation, payload) =>
        bridgeClient.request(operation, payload, {timeoutMs: TIMEOUT_MS});
    const deviceRequest = (operation, payload = {}) =>
        deviceClient.request(operation, payload, {timeoutMs: TIMEOUT_MS});

    // Reads the first message on a topic, e.g. a retained one.
    async function readOnce(topic) {
        const message = new Promise((resolve) => {
            raw.on("message", function onMessage(receivedTopic, payload) {
                if (receivedTopic !== topic) return;
                raw.removeListener("message", onMessage);
                resolve(JSON.parse(payload.toString()));
            });
        });
        await raw.subscribe(topic);
        try {
            return await message;
        } finally {
            await raw.unsubscribe(topic);
        }
    }

    beforeAll(async () => {
        raw = await mqtt.connectAsync(BROKER_URI, {protocolVersion: 5});
        bridge = new DabBridge(bridgeId);
        await bridge.init(BROKER_URI);
        // Client.request() publishes to dab/<id>/<operation>.
        bridgeClient = await connect(BROKER_URI, `bridge/${bridgeId}`);
        deviceClient = await connect(BROKER_URI, deviceId);
    });

    afterAll(async () => {
        await bridge?.stop();
        await bridgeClient?.end();
        await deviceClient?.end();
        if (raw) {
            for (const topic of [`dab/bridge/${bridgeId}/messages`, `dab/${deviceId}/messages`]) {
                await raw.publish(topic, "", {retain: true});
            }
            await raw.end();
        }
    });

    describe("bridge routes", () => {
        test("publishes the bridge version as a retained message", async () => {
            const {version} = JSON.parse(readFileSync("./package.json", "utf8"));
            await expect(readOnce(`dab/bridge/${bridgeId}/version`)).resolves.toEqual({status: 200, version});
        });

        test("add-device without ip is rejected with 400", async () => {
            await expect(bridgeRequest("add-device", {})).rejects.toMatchObject({status: 400});
        });

        test("add-device of an incompatible device fails with 500", async () => {
            await expect(bridgeRequest("add-device", {ip: "192.0.2.99"})).rejects.toMatchObject({status: 500});
        });

        test("add-device onboards the device", async () => {
            await expect(bridgeRequest("add-device", {ip: DEVICE_IP, dabDeviceId: deviceId}))
                .resolves.toEqual({status: 200, deviceId});
        });

        test("add-device of an IP already onboarded is a 409", async () => {
            await expect(bridgeRequest("add-device", {ip: DEVICE_IP})).rejects.toMatchObject({status: 409});
        });

        test("list-devices returns the ip and Device ID", async () => {
            await expect(bridgeRequest("list-devices", {}))
                .resolves.toEqual({status: 200, deviceList: [{ip: DEVICE_IP, deviceId}]});
        });

        test("remove-device of an unknown IP is a 412", async () => {
            await expect(bridgeRequest("remove-device", {ip: "192.0.2.98"})).rejects.toMatchObject({status: 412});
        });

        test("dab/discovery returns the ip and Device ID", async () => {
            const responseTopic = `_response/dab/discovery/${uuidv4()}`;
            const responses = [];
            raw.on("message", (topic, payload) => {
                if (topic === responseTopic) responses.push(JSON.parse(payload.toString()));
            });
            await raw.subscribe(responseTopic);
            await raw.publish("dab/discovery", "{}", {properties: {responseTopic, correlationData: Buffer.from("it")}});
            // Every device on the broker answers, so wait for ours.
            for (let i = 0; i < 50 && !responses.some((r) => r.deviceId === deviceId); i++) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
            await raw.unsubscribe(responseTopic);
            expect(responses).toContainEqual({status: 200, ip: DEVICE_IP, deviceId});
        });
    });

    describe("device routes", () => {
        test("a handler response is returned with status 200", async () => {
            await expect(deviceRequest("applications/list"))
                .resolves.toEqual({status: 200, applications: [{appId: "netflix"}]});
        });

        test("a valid system/settings/set request reaches the handler", async () => {
            const outputResolution = {width: 3840, height: 2160, frequency: 60};
            await expect(deviceRequest("system/settings/set", {outputResolution}))
                .resolves.toEqual({status: 200, outputResolution});
        });

        test.each([
            ["system/settings/set", {unknownSetting: true}],
            ["content/open", {}],
            ["applications/install", {appId: "netflix"}],
        ])("withValidation rejects an invalid %s request with 400", async (operation, payload) => {
            const error = await deviceRequest(operation, payload).catch((e) => e);
            expect(error).toMatchObject({status: 400});
            expect(typeof error.error).toBe("string");
        });

        test("a 2.1 status code from the handler is returned as is", async () => {
            await expect(deviceRequest("applications/install", {appId: "netflix", url: "https://example.com/app"}))
                .rejects.toEqual({status: 408, error: "Install did not complete within the timeout"});
        });

        test("an operation the device does not implement returns 501", async () => {
            await expect(deviceRequest("applications/clear-data", {appId: "netflix"}))
                .rejects.toMatchObject({status: 501});
        });

        test("a handler that throws returns 500", async () => {
            await expect(deviceRequest("applications/launch", {appId: "netflix"}))
                .rejects.toMatchObject({status: 500});
        });

        test("remove-device stops the device", async () => {
            await expect(bridgeRequest("remove-device", {ip: DEVICE_IP})).resolves.toEqual({status: 200});
            await expect(bridgeRequest("list-devices", {})).resolves.toEqual({status: 200, deviceList: []});
            await expect(deviceClient.request("applications/list", {}, {timeoutMs: 1000}))
                .rejects.toThrow(/Failed to receive response/);
        });
    });
});
