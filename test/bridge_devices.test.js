import { jest } from "@jest/globals";
import { DabBridge } from "../src/bridge.js";
import { DabDeviceInterface } from "../src/interface/dab_device_interface.js";
import { PartnerDabDevice } from "../src/partner/partner_dab_device.js";

describe("DabBridge.addDevice() dabDeviceId validation", () => {
    beforeAll(() => {
        // Skip the MQTT connection made when a device is onboarded.
        jest.spyOn(DabDeviceInterface.prototype, "init").mockResolvedValue();
    });

    afterAll(() => {
        jest.restoreAllMocks();
    });

    test.each(["Device1", "device.1", "device 1", ""])("rejects %p", async (dabDeviceId) => {
        const bridge = new DabBridge("test-bridge");
        const response = await bridge.addDevice({ip: "192.0.2.1", dabDeviceId});
        expect(response.status).toBe(400);
        expect(bridge.deviceMap.size).toBe(0);
    });

    test.each(["device-1", "dev_1", "0a1b2c"])("accepts %p", async (dabDeviceId) => {
        const bridge = new DabBridge("test-bridge");
        const response = await bridge.addDevice({ip: "192.0.2.1", dabDeviceId, skipValidation: true});
        expect(response).toEqual({status: 200, deviceId: dabDeviceId});
        expect(bridge.deviceMap.get("192.0.2.1").dabDeviceID).toBe(dabDeviceId);
    });
});

describe("PartnerDabDevice.discovery()", () => {
    test("returns status, ip and deviceId", async () => {
        const device = new PartnerDabDevice("test-device", "192.0.2.1");
        expect(await device.discovery()).toEqual({status: 200, ip: "192.0.2.1", deviceId: "test-device"});
    });
});

describe("DabBridge.listDevices()", () => {
    test("returns the ip and Device ID of each onboarded device", async () => {
        const bridge = new DabBridge("test-bridge");
        bridge.deviceMap.set("192.0.2.1", {dabDeviceID: "device-1"});
        expect(await bridge.listDevices({})).toEqual({
            status: 200,
            deviceList: [{ip: "192.0.2.1", deviceId: "device-1"}],
        });
    });
});

describe("DabBridge.addDevice() stable Device ID", () => {
    let getDeviceId;
    let stop;

    beforeEach(() => {
        jest.spyOn(DabDeviceInterface.prototype, "init").mockResolvedValue();
        stop = jest.spyOn(DabDeviceInterface.prototype, "stop").mockResolvedValue();
        getDeviceId = jest.spyOn(PartnerDabDevice, "getDeviceId").mockResolvedValue(undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test("uses the partner Device ID, normalized to the spec charset", async () => {
        getDeviceId.mockResolvedValue("STB AA:BB:CC:DD:EE:FF");
        const bridge = new DabBridge("test-bridge");
        const response = await bridge.addDevice({ip: "192.0.2.1", skipValidation: true});
        expect(getDeviceId).toHaveBeenCalledWith("192.0.2.1");
        expect(response).toEqual({status: 200, deviceId: "stb_aa_bb_cc_dd_ee_ff"});
    });

    test.each([undefined, null, ""])("falls back to a random Device ID when the partner returns %p", async (id) => {
        getDeviceId.mockResolvedValue(id);
        const bridge = new DabBridge("test-bridge");
        const response = await bridge.addDevice({ip: "192.0.2.1", skipValidation: true});
        expect(response.status).toBe(200);
        expect(response.deviceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    });

    test("dabDeviceId in the request takes precedence", async () => {
        getDeviceId.mockResolvedValue("serial-1");
        const bridge = new DabBridge("test-bridge");
        const response = await bridge.addDevice({ip: "192.0.2.1", dabDeviceId: "device-1", skipValidation: true});
        expect(response.deviceId).toBe("device-1");
        expect(getDeviceId).not.toHaveBeenCalled();
    });

    test("the same device onboarded with a new IP replaces its old entry", async () => {
        getDeviceId.mockResolvedValue("serial-1");
        const bridge = new DabBridge("test-bridge");
        await bridge.addDevice({ip: "192.0.2.1", skipValidation: true});
        const oldDevice = bridge.deviceMap.get("192.0.2.1");

        const response = await bridge.addDevice({ip: "192.0.2.2", skipValidation: true});

        expect(response).toEqual({status: 200, deviceId: "serial-1"});
        expect(stop).toHaveBeenCalledTimes(1);
        expect(stop.mock.contexts[0]).toBe(oldDevice);
        expect(await bridge.listDevices()).toEqual({status: 200, deviceList: [{ip: "192.0.2.2", deviceId: "serial-1"}]});
        expect(await bridge.deviceMap.get("192.0.2.2").discovery())
            .toEqual({status: 200, ip: "192.0.2.2", deviceId: "serial-1"});
    });

    test("a different device keeps its entry", async () => {
        const bridge = new DabBridge("test-bridge");
        await bridge.addDevice({ip: "192.0.2.1", dabDeviceId: "device-1", skipValidation: true});
        await bridge.addDevice({ip: "192.0.2.2", dabDeviceId: "device-2", skipValidation: true});
        expect(stop).not.toHaveBeenCalled();
        expect(bridge.deviceMap.size).toBe(2);
    });

    test("an IP already onboarded is still a conflict", async () => {
        getDeviceId.mockResolvedValue("serial-1");
        const bridge = new DabBridge("test-bridge");
        await bridge.addDevice({ip: "192.0.2.1", skipValidation: true});
        expect((await bridge.addDevice({ip: "192.0.2.1", skipValidation: true})).status).toBe(409);
        expect(stop).not.toHaveBeenCalled();
    });
});
