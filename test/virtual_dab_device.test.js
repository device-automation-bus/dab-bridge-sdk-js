import { gunzipSync } from "zlib";
import { VirtualDabDevice } from "../src/partner/virtual_dab_device.js";
import { validateSystemSettingsListResponse, validateSystemSettingsGetResponse } from "../src/interface/dab_validation.js";

const newDevice = () => new VirtualDabDevice("virtual-test", "192.0.2.10");

// Names of the entries in an uncompressed tar archive
function tarNames(tar) {
    const names = [];
    for (let offset = 0; offset + 512 <= tar.length && tar[offset] !== 0;) {
        names.push(tar.toString("ascii", offset, offset + 100).replace(/\0.*$/s, ""));
        const size = parseInt(tar.toString("ascii", offset + 124, offset + 136), 8);
        offset += 512 + Math.ceil(size / 512) * 512;
    }
    return names;
}

describe("VirtualDabDevice", () => {
    test("derives a stable Device ID from the IP", async () => {
        await expect(VirtualDabDevice.getDeviceId("192.0.2.10")).resolves.toBe("virtual-192.0.2.10");
    });

    test("launch, background exit and stop change the application state", async () => {
        const device = newDevice();
        await expect(device.launchApp({appId: "YouTube"})).resolves.toEqual({status: 200});
        await expect(device.getAppState({appId: "YouTube"})).resolves.toEqual({status: 200, state: "FOREGROUND"});
        await expect(device.launchApp({appId: "Netflix"})).resolves.toEqual({status: 200});
        await expect(device.getAppState({appId: "YouTube"})).resolves.toEqual({status: 200, state: "BACKGROUND"});
        await expect(device.exitApp({appId: "Netflix", background: true}))
            .resolves.toEqual({status: 200, state: "BACKGROUND"});
        await expect(device.exitApp({appId: "Netflix"})).resolves.toEqual({status: 200, state: "STOPPED"});
    });

    test("rejects an invalid appId with 400 and an unknown one with 404", async () => {
        const device = newDevice();
        await expect(device.launchApp({appId: true})).resolves.toMatchObject({status: 400});
        await expect(device.launchApp({appId: "invalid"})).resolves.toMatchObject({status: 404});
        await expect(device.uninstallApp({appId: "com.example!@#"})).resolves.toMatchObject({status: 404});
    });

    test("install answers 408 when the timeout is shorter than the installation", async () => {
        const device = newDevice();
        await expect(device.installApp({appId: "Sample_App", url: "https://example.com/app.pkg", timeout: 0}))
            .resolves.toMatchObject({status: 408});
        await expect(device.installApp({appId: "Sample_App", url: "https://example.com/app.pkg", timeout: 60}))
            .resolves.toEqual({status: 200});
        await expect(device.getAppState({appId: "Sample_App"})).resolves.toEqual({status: 200, state: "STOPPED"});
        await expect(device.uninstallApp({appId: "Sample_App"})).resolves.toEqual({status: 200});
    });

    test("settings list and get pass the response validators", async () => {
        const device = newDevice();
        expect(validateSystemSettingsListResponse(await device.listSystemSettings())).toBeNull();
        expect(validateSystemSettingsGetResponse(await device.getSystemSettings())).toBeNull();
    });

    test("set applies supported values and rejects the others with 400", async () => {
        const device = newDevice();
        await expect(device.setSystemSettings({audioVolume: 10, timeZone: "America/Los_Angeles"}))
            .resolves.toEqual({status: 200, audioVolume: 10, timeZone: "America/Los_Angeles"});
        await expect(device.setSystemSettings({audioVolume: 120})).resolves.toMatchObject({status: 400});
        await expect(device.setSystemSettings({pictureMode: "FilmMaker"})).resolves.toMatchObject({status: 400});
        await expect(device.getSystemSettings()).resolves.toMatchObject({audioVolume: 10});
    });

    test("stop-collection answers with chunks of a tar.gz holding the DAB log folders", async () => {
        const device = newDevice();
        await expect(device.stopSystemLogCollection()).resolves.toMatchObject({status: 400});
        await expect(device.startSystemLogCollection()).resolves.toEqual({status: 200});
        await expect(device.startSystemLogCollection()).resolves.toEqual({status: 200});

        const chunks = await device.stopSystemLogCollection();
        expect(chunks.map((chunk) => chunk.remainingChunks)).toEqual([2, 1, 0]);
        const archive = Buffer.from(chunks.map((chunk) => chunk.logArchive).join(""), "base64");
        expect(tarNames(gunzipSync(archive))).toEqual(
            expect.arrayContaining(["system/", "application/", "crash/"]));
        await expect(device.stopSystemLogCollection()).resolves.toMatchObject({status: 400});
    });

    test("factory reset keeps the Device ID and restores the defaults", async () => {
        const device = newDevice();
        const {uptimeSince} = await device.deviceInfo();
        await device.setSystemSettings({audioVolume: 10});
        await device.setPowerMode({powerMode: "Standby"});
        await new Promise((resolve) => setTimeout(resolve, 5));

        await expect(device.factoryReset()).resolves.toEqual({status: 200});
        const info = await device.deviceInfo();
        expect(info.deviceId).toBe("virtual-test");
        expect(info.uptimeSince).toBeGreaterThan(uptimeSince);
        await expect(device.getSystemSettings()).resolves.toMatchObject({audioVolume: 50});
        await expect(device.getPowerMode()).resolves.toEqual({status: 200, powerMode: "Active"});
    });

    test("key presses accept listed keys and reject the others with 400", async () => {
        const device = newDevice();
        await expect(device.keyPress({keyCode: "KEY_MUTE"})).resolves.toEqual({status: 200});
        await expect(device.getSystemSettings()).resolves.toMatchObject({mute: true});
        await expect(device.keyPress({keyCode: "dummy"})).resolves.toMatchObject({status: 400});
        await expect(device.keyPressLong({keyCode: "KEY_UP", durationMs: 0})).resolves.toMatchObject({status: 400});
        await expect(device.keyPressLong({keyCode: "KEY_UP", durationMs: 10})).resolves.toEqual({status: 200});
    });

    test("content open brings the application to the foreground and answers 404 for an unknown entry", async () => {
        const device = newDevice();
        const {entries} = await device.searchContent({searchText: "home"});
        expect(entries.length).toBeGreaterThan(0);
        await expect(device.openContent({entryId: entries[0].entryId})).resolves.toEqual({status: 200});
        await expect(device.getAppState({appId: entries[0].appId}))
            .resolves.toEqual({status: 200, state: "FOREGROUND"});
        await expect(device.openContent({entryId: "unknown"})).resolves.toMatchObject({status: 404});
    });

    test("voice set enables a voice system and send-text needs an enabled one", async () => {
        const device = newDevice();
        await expect(device.sendVoiceText({requestText: "hello", voiceSystem: "AmazonAlexa"}))
            .resolves.toMatchObject({status: 400});
        await expect(device.voiceSet({voiceSystem: {name: "AmazonAlexa", enabled: true}}))
            .resolves.toEqual({status: 200, voiceSystem: {name: "AmazonAlexa", enabled: true}});
        await expect(device.sendVoiceText({requestText: "hello", voiceSystem: "AmazonAlexa"}))
            .resolves.toEqual({status: 200});
    });
});
