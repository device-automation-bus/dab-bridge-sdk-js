import { jest } from "@jest/globals";
import { DabClient } from "../src/interface/dab_client.js";

describe("DabClient", () => {
  let mqtt;
  let client;

  beforeEach(() => {
    mqtt = {
      request: jest.fn(async () => ({ status: 200 })),
      discovery: jest.fn(async () => []),
      subscribeOnce: jest.fn(),
    };
    client = new DabClient(mqtt);
  });

  test("requests version and device/info instead of reading retained messages", async () => {
    await client.version();
    await client.deviceInfo();
    expect(mqtt.request.mock.calls).toEqual([["version"], ["device/info"]]);
    expect(mqtt.subscribeOnce).not.toHaveBeenCalled();
  });

  test.each([
    ["exitApp", ["netflix", true], "applications/exit", { appId: "netflix", background: true }],
    ["startDeviceTelemetry", [1000], "device-telemetry/start", { duration: 1000 }],
    ["startAppTelemetry", ["netflix", 1000], "app-telemetry/start", { appId: "netflix", duration: 1000 }],
    ["stopAppTelemetry", ["netflix"], "app-telemetry/stop", { appId: "netflix" }],
    ["launchAppWithContent", ["netflix", "c1", ["-a"]], "applications/launch-with-content",
      { appId: "netflix", contentId: "c1", parameters: ["-a"] }],
    ["getAppState", ["netflix"], "applications/get-state", { appId: "netflix" }],
    ["installApp", ["netflix", "https://example.com/app.ipk", "ipk", 30000], "applications/install",
      { appId: "netflix", url: "https://example.com/app.ipk", format: "ipk", timeout: 30000 }],
    ["uninstallApp", ["netflix"], "applications/uninstall", { appId: "netflix" }],
    ["clearAppData", ["netflix"], "applications/clear-data", { appId: "netflix" }],
    ["installAppFromAppStore", ["netflix", "store-1"], "applications/install-from-app-store",
      { appId: "netflix", appStoreId: "store-1" }],
    ["setPowerMode", ["Standby"], "system/power-mode/set", { powerMode: "Standby" }],
  ])("%s sends the 2.1 request", async (method, args, topic, payload) => {
    await client[method](...args);
    expect(mqtt.request).toHaveBeenCalledWith(topic, payload);
  });

  test.each([
    ["getPowerMode", "system/power-mode/get"],
    ["factoryReset", "system/factory-reset"],
    ["networkReset", "system/network-reset"],
    ["startLogCollection", "system/logs/start-collection"],
    ["stopLogCollection", "system/logs/stop-collection"],
  ])("%s requests %s", async (method, topic) => {
    await client[method]();
    expect(mqtt.request).toHaveBeenCalledWith(topic);
  });

  test("exitApp does not send force", async () => {
    await client.exitApp("netflix");
    expect(mqtt.request).toHaveBeenCalledWith("applications/exit", { appId: "netflix", background: false });
  });

  test("discovery uses the discovery topic", async () => {
    await client.discovery();
    expect(mqtt.discovery).toHaveBeenCalledWith("discovery");
  });
});
