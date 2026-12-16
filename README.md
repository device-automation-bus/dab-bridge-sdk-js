# Device Automation Bus Bridge SDK

This project is a reference template that can be used to develop a DAB Bridge that is compliant with the DAB 2.0 and 2.1 specifications.

More details on the general usage for DAB Bridges can be found in the DAB User Guide.

## Structure Overview

This bridge is split into two primary components:

- Bridge Specific Components
- Partner DAB Operations Implementation

This bridge is designed such that a DAB Partner only needs to fill in their implementation of various DAB operations.

The MQTT5 request-response model, parsing parameters, routing to appropriate files, multiple device management, and other boiler-plate code is already implemented within the bridge specific components.

The partner specific implementation component is located under `src/partner/`. A sample `PartnerDabDevice` implementation has been started for you.

Here is a brief visualization of how the bridge works end-to-end. Details can be found in comments throughout the source code.

![](test/bridge_lifecycle_diagram.png)

## Implementation Steps

1. Fork or clone this repository
2. Install all dependencies with `npm install`
3. Navigate to `src/partner/`
4. Implement each DAB operation within each file as per the specification. MQTT input parsing and output delivery is already handled by the bridge. Simply use the parameters that comes through the `data` parameter of each function, and return responses as expected.
5. Run the DAB Bridge with your device target implementation using `node src/index.js`
6. Onboard your real device using the device management operations specified below and begin using DAB operations.

Run sanity unit tests using `npm run test`, and use the Compliance Suite tool to run tests end-to-end with the device.

`npm run test:integration` runs the bridge against a real MQTT broker, with a test device in place of `PartnerDabDevice`. The broker defaults to `mqtt://localhost:1883`. Set `DAB_BROKER_URI` to use another one, for example the mosquitto of a target board:

```
DAB_BROKER_URI=mqtt://<board-ip>:1883 npm run test:integration
```

## CLI Parameters

```
❯ node index.js --help
DAB JS Bridge
Usage: index [options]

Options:
  -i, --bridgeID <string>  The bridge-id on the network. Generates a random bridge-id string if
                           blank. Example: -i myPartnerBridgeName (Optional) 
                           
  -b, --brokerURI <string> The URI of the MQTT broker. Defaults to mqtt://localhost:1883 if blank.
                           Example: -b http://192.168.1.123 (Optional) 
                           
  --virtual                Onboard VirtualDabDevice instead of PartnerDabDevice, a device simulated in
                           memory that needs no hardware. Accepts any IP in add-device. (Optional)

  -h, --help               Display help for command
```

## Virtual device

`src/partner/virtual_dab_device.js` is a complete example implementation of `DabDeviceInterface`. Use it as a template next to `PartnerDabDevice`: it implements every DAB 2.1 operation on a device simulated in memory (application states, settings, power mode, voice, chunked logs). It needs no hardware, so you can also use it to try the bridge and to run the DAB Compliance Suite end to end.

To use it, start the bridge with `--virtual` and onboard any IP:

```
$ node src/index.js --virtual -i virtual-bridge
$ mosquitto_pub -t dab/bridge/virtual-bridge/add-device -m '{ "ip": "127.0.0.1" }' -D publish response-topic "my/response/topic"
```

The Device ID is `virtual-<ip>` with `.` replaced by `_`, here `virtual-127_0_0_1`. Use it in DAB topics and in the Compliance Suite (`-I virtual-127_0_0_1`).

### Examples

In these examples, we specify the response topic as `my/response/topic`.

Install `mosquitto_pub` to act as an DAB user client.

### Onboard a device to the bridge

When you onboard a device to the Bridge, your implementation / extension of `DabDeviceInterface` will be instantiated and stored.
There can be multiple instances of your implementation, but the Bridge is responsible for managing these. 

If you know the IP of your board on your local network, add it directly to the bridge, using `mosquitto_pub` :

```
$ mosquitto_pub -t dab/bridge/<bridge-name>/add-device -m '{ "ip": "<device-ip>" }' -D publish response-topic "my/response/topic"
```

The result will be published in `my/response/topic`.

```
{
    "status": 200,
    "deviceId": <dab-device-id> // Uniquely generated ID for the added device, use this for any DAB operations moving forward
}
```

The Device ID should stay the same across bridge restarts and factory resets. Implement `PartnerDabDevice.getDeviceId()` to derive it from a stable device property, such as the serial number or MAC address. Otherwise, the bridge generates a random one.

If the device IP changes, for example after `system/network-reset`, add the device again with its new IP. When it has the same Device ID, the bridge replaces the old entry.

### Removing a device from the bridge

To remove a device from the bridge with `mosquitto_pub` :

```
$ mosquitto_pub -t dab/bridge/<bridge-name>/remove-device -m '{ "ip": "<device-ip>" }' -D publish response-topic "my/response/topic"
```

The result will be published in `my/response/topic`.

### List all devices connected to the bridge

```
$ mosquitto_pub -t dab/bridge/<bridge-name>/list-devices -m '{}' -D publish response-topic "my/response/topic"
```

Assuming the unique device ID of our device in this example is `device0`.

### Sending DAB Commands

Given the DAB deviceID of our example (`device0`), send DAB commands like so:

#### Do a health check

```
mosquitto_pub -t dab/device0/health-check/get -m '{}' -D publish response-topic "my/response/topic"
```

#### List applications on a device

```
mosquitto_pub -t dab/device0/applications/list -m '{}' -D publish response-topic "my/response/topic"
```

#### Start an application on a device

```
mosquitto_pub -t dab/device0/applications/launch -m '{ "appId": "Cobalt" }' -D publish response-topic "my/response/topic"
```

#### List system settings that are available to configure on a device 

```
mosquitto_pub -t dab/device0/system/settings/list -m '{}' -D publish response-topic "my/response/topic"
```

#### List the operations a device supports

```
mosquitto_pub -t dab/device0/operations/list -m '{}' -D publish response-topic "my/response/topic"
```

### DAB 2.1 operations

#### Get and set the power mode

```
mosquitto_pub -t dab/device0/system/power-mode/get -m '{}' -D publish response-topic "my/response/topic"
mosquitto_pub -t dab/device0/system/power-mode/set -m '{ "powerMode": "Standby" }' -D publish response-topic "my/response/topic"
```

The power modes are `Active`, `Standby` and `Deep Sleep`.

#### Exit an application to the background

```
mosquitto_pub -t dab/device0/applications/exit -m '{ "appId": "Cobalt", "background": true }' -D publish response-topic "my/response/topic"
```

#### Install an application

```
mosquitto_pub -t dab/device0/applications/install -m '{ "appId": "Cobalt", "url": "https://example.com/cobalt.pkg", "timeout": 60 }' -D publish response-topic "my/response/topic"
```

#### Search and open content

```
mosquitto_pub -t dab/device0/content/search -m '{ "searchText": "nature" }' -D publish response-topic "my/response/topic"
mosquitto_pub -t dab/device0/content/open -m '{ "entryId": "<entry-id>" }' -D publish response-topic "my/response/topic"
```

#### Collect system logs

```
mosquitto_pub -t dab/device0/system/logs/start-collection -m '{}' -D publish response-topic "my/response/topic"
mosquitto_pub -t dab/device0/system/logs/stop-collection -m '{}' -D publish response-topic "my/response/topic"
```

`stop-collection` answers with several responses on the response topic. Each one carries a `logArchive` chunk and `remainingChunks`, which reaches 0 on the last one.
