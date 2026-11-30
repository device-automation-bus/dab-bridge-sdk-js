import { Client } from "../src/lib/mqtt_client/client.js";
import { jest } from "@jest/globals";

describe("Client.request", () => {
  test("resolves with the response whose MQTT 5 correlation data matches", async () => {
    let onMessage;
    const wrapped = {
      setOnMessage: jest.fn((cb) => { onMessage = cb; }),
      subscribe: jest.fn(),
      unsubscribe: jest.fn(),
      end: jest.fn(),
      publish: jest.fn(() => Promise.resolve()),
    };
    const client = new Client(wrapped, "device-1");
    const reqPromise = client.request("applications/list", {}, { qos: 1, timeoutMs: 1000 });

    const { responseTopic, correlationData } = wrapped.publish.mock.calls[0][2].properties;
    const deliver = (id, body) =>
      onMessage(responseTopic, Buffer.from(JSON.stringify(body)), {
        topic: responseTopic,
        properties: { correlationData: Buffer.from(id) },
      });

    deliver("other-request", { status: 200, applications: ["wrong"] });
    deliver(correlationData, { status: 200, applications: [] });

    await expect(reqPromise).resolves.toEqual({ status: 200, applications: [] });
  });
});

describe("Client.discovery", () => {
  test("collects the matching successful responses until the timeout", async () => {
    jest.useFakeTimers();
    try {
      let onMessage;
      const wrapped = {
        setOnMessage: jest.fn((cb) => { onMessage = cb; }),
        subscribe: jest.fn(),
        unsubscribe: jest.fn(),
        end: jest.fn(),
        publish: jest.fn(() => Promise.resolve()),
      };
      const client = new Client(wrapped, "user-client");
      const discovery = client.discovery("discovery", {}, { timeoutMs: 500 });

      const [requestTopic, payload, { properties }] = wrapped.publish.mock.calls[0];
      expect(requestTopic).toBe("dab/discovery");
      expect(payload).toEqual({});
      const deliver = (id, body) =>
        onMessage(properties.responseTopic, Buffer.from(JSON.stringify(body)), {
          topic: properties.responseTopic,
          properties: { correlationData: Buffer.from(id) },
        });

      deliver(properties.correlationData, { status: 200, ip: "192.0.2.1", deviceId: "device-1" });
      deliver("other-request", { status: 200, ip: "192.0.2.9", deviceId: "wrong" });
      deliver(properties.correlationData, { status: 501, error: "not implemented" });
      deliver(properties.correlationData, { status: 200, ip: "192.0.2.2", deviceId: "device-2" });

      jest.advanceTimersByTime(500);
      await expect(discovery).resolves.toEqual([
        { status: 200, ip: "192.0.2.1", deviceId: "device-1" },
        { status: 200, ip: "192.0.2.2", deviceId: "device-2" },
      ]);
      expect(wrapped.unsubscribe).toHaveBeenCalledWith(properties.responseTopic);
    } finally {
      jest.useRealTimers();
    }
  });
});
