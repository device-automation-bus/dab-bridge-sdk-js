import { gzipSync } from "zlib";
import { DabDeviceInterface } from "../interface/dab_device_interface.js";
import { getLogger } from "../lib/util.js";
const logger = getLogger();

/*
 * A virtual DAB device that keeps its whole state in memory. It needs no hardware, so the bridge and the
 * DAB Compliance Suite can run end to end on any machine: start the bridge with --virtual and onboard any IP.
 *
 * It answers every operation as the DAB 2.1 specification describes, and it is also a worked example of a
 * PartnerDabDevice implementation. It does not drive a real device: launching an application only changes
 * its state here.
 */

// 1x1 PNG, used for output/image and as the content poster
const PNG_DATA_URL = "data:image/png;base64," +
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

// Key codes from the DAB 2.1 key code table
const KEY_CODES = [
    "KEY_POWER", "KEY_HOME", "KEY_VOLUME_UP", "KEY_VOLUME_DOWN", "KEY_MUTE", "KEY_CHANNEL_UP",
    "KEY_CHANNEL_DOWN", "KEY_MENU", "KEY_EXIT", "KEY_INFO", "KEY_GUIDE", "KEY_CAPTIONS", "KEY_UP",
    "KEY_PAGE_UP", "KEY_PAGE_DOWN", "KEY_RIGHT", "KEY_DOWN", "KEY_LEFT", "KEY_ENTER", "KEY_BACK", "KEY_PLAY",
    "KEY_PLAY_PAUSE", "KEY_PAUSE", "KEY_RECORD", "KEY_STOP", "KEY_REWIND", "KEY_FAST_FORWARD",
    "KEY_SKIP_REWIND", "KEY_SKIP_FAST_FORWARD", "KEY_0", "KEY_1", "KEY_2", "KEY_3", "KEY_4", "KEY_5", "KEY_6",
    "KEY_7", "KEY_8", "KEY_9", "KEY_RED", "KEY_GREEN", "KEY_YELLOW", "KEY_BLUE"
];

const PREINSTALLED_APPS = [
    {appId: "YouTube", friendlyName: "YouTube", version: "26.0"},
    {appId: "Netflix", friendlyName: "Netflix", version: "6.3"},
    {appId: "PrimeVideo", friendlyName: "Prime Video", version: "3.0"}
];

// Applications that install-from-app-store can install
const APP_STORE = [
    {appId: "Sample_App", friendlyName: "Sample App", version: "1.0"},
    {appId: "Sample_App1", friendlyName: "Sample App 1", version: "1.0"}
];

// The catalog includes the entryId and contentId used by the DAB Compliance Suite requests.
const CONTENT = [
    {entryId: "b8884dfa-60e8-448a-99f3-bcf283dcc903", appId: "YouTube", title: "Home Cooking Basics",
        categories: ["Video", "Trending"]},
    {entryId: "CNeakmoER7Q", appId: "YouTube", title: "Nature at Home", categories: ["Video"]},
    {entryId: "netflix-movie-1", appId: "Netflix", title: "The Long Road Home", categories: ["Movies"]},
    {entryId: "prime-show-1", appId: "PrimeVideo", title: "City Lights", categories: ["TvShows",
        "ContinueWatching"]}
];

const SETTINGS_CAPABILITIES = {
    language: ["en-US", "pt-BR", "es-ES", "fr-FR", "de-DE"],
    outputResolution: [
        {width: 1280, height: 720, frequency: 60},
        {width: 1920, height: 1080, frequency: 60},
        {width: 3840, height: 2160, frequency: 60}
    ],
    memc: true,
    cec: true,
    lowLatencyMode: true,
    matchContentFrameRate: ["EnabledAlways", "EnabledSeamlessOnly", "Disabled"],
    hdrOutputMode: ["AlwaysHdr", "HdrOnPlayback", "DisableHdr"],
    pictureMode: ["Standard", "Dynamic", "Movie", "Sports", "Game"],
    audioOutputMode: ["Stereo", "MultichannelPcm", "PassThrough", "Auto"],
    audioOutputSource: ["NativeSpeaker", "HDMI", "Optical", "Auto"],
    videoInputSource: ["Home", "HDMI1", "HDMI2", "Cast"],
    audioVolume: {min: 0, max: 100},
    mute: true,
    textToSpeech: true,
    brightness: {min: 0, max: 100},
    contrast: {min: 0, max: 100},
    timeZone: ["UTC", "America/Los_Angeles", "America/New_York", "America/Sao_Paulo", "Europe/London"],
    screenSaver: true,
    screenSaverMinTimeout: 30,
    personalizedAds: true,
    highContrastText: true,
    identifierForAdvertising: true
};

const DEFAULT_SETTINGS = {
    language: "en-US",
    outputResolution: {width: 1920, height: 1080, frequency: 60},
    memc: false,
    cec: true,
    lowLatencyMode: false,
    matchContentFrameRate: "Disabled",
    hdrOutputMode: "HdrOnPlayback",
    pictureMode: "Standard",
    audioOutputMode: "Auto",
    audioOutputSource: "Auto",
    videoInputSource: "Home",
    audioVolume: 50,
    mute: false,
    textToSpeech: false,
    brightness: 50,
    contrast: 50,
    timeZone: "UTC",
    screenSaver: true,
    screenSaverTimeout: 300,
    personalizedAds: false,
    highContrastText: false,
    identifierForAdvertising: "00000000-0000-0000-0000-000000000000"
};

const VOICE_SYSTEMS = [
    {name: "GoogleAssistant", enabled: true},
    {name: "AmazonAlexa", enabled: false}
];

// stop-collection sends the archive in this many chunks
const LOG_CHUNKS = 3;

// How long applications/install takes
const INSTALL_MS = 500;

const RANGE_SETTINGS = ["audioVolume", "brightness", "contrast"];
const LIST_SETTINGS = ["language", "matchContentFrameRate", "hdrOutputMode", "pictureMode", "audioOutputMode",
    "audioOutputSource", "videoInputSource", "timeZone"];

function hasText(value) {
    return typeof value === "string" && value.trim().length > 0;
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Checks the RIFF header and that the fmt and data chunks fit in the file, which catches truncated files
function isWav(audio) {
    if (audio.length < 12 || audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE")
        return false;
    if (audio.readUInt32LE(4) + 8 !== audio.length) return false;
    const chunks = new Set();
    for (let offset = 12; offset + 8 <= audio.length;) {
        const size = audio.readUInt32LE(offset + 4);
        if (offset + 8 + size > audio.length) return false;
        chunks.add(audio.toString("ascii", offset, offset + 4));
        offset += 8 + size + (size % 2);
    }
    return chunks.has("fmt ") && chunks.has("data");
}

/**
 * Builds a gzipped tar archive in memory, so the bridge needs no extra dependency.
 * @param entries {Array<{name: string, content?: string}>} A name ending in '/' is a directory.
 */
function tarGz(entries) {
    const blocks = [];
    for (const entry of entries) {
        const isDir = entry.name.endsWith("/");
        const data = Buffer.from(isDir ? "" : entry.content);
        const header = Buffer.alloc(512);
        header.write(entry.name, 0, 100);
        header.write(isDir ? "0000755\0" : "0000644\0", 100);
        header.write("0000000\0", 108);
        header.write("0000000\0", 116);
        header.write(data.length.toString(8).padStart(11, "0") + "\0", 124);
        header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0", 136);
        header.write("        ", 148);
        header.write(isDir ? "5" : "0", 156);
        header.write("ustar\0" + "00", 257);
        let checksum = 0;
        for (const byte of header) checksum += byte;
        header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148);
        blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
    blocks.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(blocks));
}

export class VirtualDabDevice extends DabDeviceInterface {

    static async isCompatible(deviceIP) {
        return true;
    }

    // Stable across bridge restarts and factory resets, e.g. virtual-127_0_0_1
    static async getDeviceId(deviceIP) {
        return `virtual-${deviceIP}`;
    }

    constructor(dabDeviceId, deviceIP) {
        super(dabDeviceId);
        this.deviceIP = deviceIP;
        this.reset();
    }

    // Factory state: preinstalled applications only, all stopped, default settings
    reset() {
        this.powerMode = "Active";
        this.voiceSystems = clone(VOICE_SYSTEMS);
        this.apps = new Map(PREINSTALLED_APPS.map((app) => [app.appId, {...app, state: "STOPPED"}]));
        this.settings = clone(DEFAULT_SETTINGS);
        this.logCollectionStartedAt = null;
        this.boot();
    }

    boot() {
        this.bootTime = Date.now();
        for (const app of this.apps.values()) app.state = "STOPPED";
    }

    // Returns the application, or a DAB error response when appId is invalid or not installed
    findApp(appId) {
        if (!hasText(appId)) return {error: this.dabResponse(400, "appId must be a non-empty string")};
        const app = this.apps.get(appId);
        if (!app) return {error: this.dabResponse(404, `Application ${appId} is not installed`)};
        return {app};
    }

    bringToForeground(app) {
        for (const other of this.apps.values()) {
            if (other.state === "FOREGROUND") other.state = "BACKGROUND";
        }
        app.state = "FOREGROUND";
    }

    deviceInfo = async () => {
        return this.dabResponse(200, {
            manufacturer: "DAB",
            model: "Virtual Device",
            serialNumber: this.dabDeviceID,
            chipset: "virtual",
            firmwareVersion: "2.1.0",
            firmwareBuild: "virtual",
            networkInterfaces: [{
                connected: true,
                macAddress: "02:00:00:00:00:01",
                ipAddress: this.deviceIP,
                dns: ["192.0.2.1"],
                type: "Ethernet"
            }],
            displayType: "External",
            screenWidthPixels: this.settings.outputResolution.width,
            screenHeightPixels: this.settings.outputResolution.height,
            uptimeSince: this.bootTime,
            deviceId: this.dabDeviceID
        });
    }

    listApps = async () => {
        const applications = [...this.apps.values()]
            .map(({appId, friendlyName, version}) => ({appId, friendlyName, version}));
        return this.dabResponse(200, {applications});
    }

    launchApp = async (data) => {
        const {app, error} = this.findApp(data.appId);
        if (error) return error;
        if (data.parameters !== undefined &&
            (!Array.isArray(data.parameters) || !data.parameters.every((p) => typeof p === "string")))
            return this.dabResponse(400, "parameters must be an array of strings");
        this.bringToForeground(app);
        return this.dabResponse();
    }

    launchWithContent = async (data) => {
        const {app, error} = this.findApp(data.appId);
        if (error) return error;
        if (!hasText(data.contentId)) return this.dabResponse(400, "contentId must be a non-empty string");
        if (data.parameters !== undefined &&
            (!Array.isArray(data.parameters) || !data.parameters.every((p) => typeof p === "string")))
            return this.dabResponse(400, "parameters must be an array of strings");
        if (!CONTENT.some((entry) => entry.appId === app.appId && entry.entryId === data.contentId))
            return this.dabResponse(404, `Content ${data.contentId} not found in ${app.appId}`);
        this.bringToForeground(app);
        return this.dabResponse();
    }

    getAppState = async (data) => {
        const {app, error} = this.findApp(data.appId);
        if (error) return error;
        return this.dabResponse(200, {state: app.state});
    }

    exitApp = async (data) => {
        const {app, error} = this.findApp(data.appId);
        if (error) return error;
        if (data.background !== undefined && typeof data.background !== "boolean")
            return this.dabResponse(400, "background must be a boolean");
        app.state = data.background ? "BACKGROUND" : "STOPPED";
        return this.dabResponse(200, {state: app.state});
    }

    // Takes INSTALL_MS, and stops with 408 when the request timeout, in seconds, is shorter
    installApp = async (data) => {
        if (!/^https?:\/\//.test(data.url)) return this.dabResponse(400, "url must be an HTTP or HTTPS URL");
        if (data.timeout !== undefined && data.timeout * 1000 < INSTALL_MS) {
            await sleep(data.timeout * 1000);
            return this.dabResponse(408, "Installation did not complete within the timeout");
        }
        await sleep(INSTALL_MS);
        this.apps.set(data.appId, {appId: data.appId, friendlyName: data.appId, version: "1.0", state: "STOPPED"});
        return this.dabResponse();
    }

    uninstallApp = async (data) => {
        const {app, error} = this.findApp(data.appId);
        if (error) return error;
        this.apps.delete(app.appId);
        return this.dabResponse();
    }

    clearAppData = async (data) => {
        const {app, error} = this.findApp(data.appId);
        if (error) return error;
        app.state = "STOPPED";
        return this.dabResponse();
    }

    installAppFromStore = async (data) => {
        const storeApp = APP_STORE.find((app) => app.appId === data.appId);
        if (!storeApp) return this.dabResponse(404, `Application ${data.appId} not found in the app store`);
        this.apps.set(storeApp.appId, {...storeApp, state: "STOPPED"});
        return this.dabResponse();
    }

    restartDevice = async () => {
        this.boot();
        return this.dabResponse();
    }

    getPowerMode = async () => {
        return this.dabResponse(200, {powerMode: this.powerMode});
    }

    setPowerMode = async (data) => {
        this.powerMode = data.powerMode;
        return this.dabResponse(200, {powerMode: this.powerMode});
    }

    factoryReset = async () => {
        this.reset();
        return this.dabResponse();
    }

    networkReset = async () => {
        return this.dabResponse();
    }

    // Starting again while collecting restarts the collection
    startSystemLogCollection = async () => {
        this.logCollectionStartedAt = new Date();
        return this.dabResponse();
    }

    // Answers with LOG_CHUNKS responses, each one carrying a piece of the base64 encoded tar.gz archive
    stopSystemLogCollection = async () => {
        if (!this.logCollectionStartedAt) return this.dabResponse(400, "Log collection was not started");
        const window = `${this.logCollectionStartedAt.toISOString()} to ${new Date().toISOString()}`;
        this.logCollectionStartedAt = null;

        const archive = tarGz([
            {name: "system/"},
            {name: "system/messages.log", content: `Virtual device system log, ${window}\n`},
            {name: "application/"},
            {name: "application/apps.log", content: [...this.apps.values()]
                    .map((app) => `${app.appId} ${app.state}`).join("\n") + "\n"},
            {name: "crash/"}
        ]).toString("base64");

        const size = Math.ceil(archive.length / LOG_CHUNKS);
        return Array.from({length: LOG_CHUNKS}, (_, i) => this.dabResponse(200, {
            logArchive: archive.substring(i * size, (i + 1) * size),
            remainingChunks: LOG_CHUNKS - 1 - i
        }));
    }

    listSupportedKeys = async () => {
        return this.dabResponse(200, {keyCodes: KEY_CODES});
    }

    // Applies the keys that change the device state, and accepts the others
    pressKey(keyCode) {
        if (!KEY_CODES.includes(keyCode)) return this.dabResponse(400, `Unsupported keyCode ${keyCode}`);
        const volume = this.settings.audioVolume;
        switch (keyCode) {
            case "KEY_POWER":
                this.powerMode = this.powerMode === "Active" ? "Standby" : "Active";
                break;
            case "KEY_VOLUME_UP":
                this.settings.audioVolume = Math.min(volume + 1, SETTINGS_CAPABILITIES.audioVolume.max);
                break;
            case "KEY_VOLUME_DOWN":
                this.settings.audioVolume = Math.max(volume - 1, SETTINGS_CAPABILITIES.audioVolume.min);
                break;
            case "KEY_MUTE":
                this.settings.mute = !this.settings.mute;
                break;
            case "KEY_HOME":
                for (const app of this.apps.values()) {
                    if (app.state === "FOREGROUND") app.state = "BACKGROUND";
                }
                break;
        }
        return this.dabResponse();
    }

    keyPress = async (data) => {
        return this.pressKey(data.keyCode);
    }

    // Answers once the key has been held for durationMs
    keyPressLong = async (data) => {
        if (!Number.isInteger(data.durationMs) || data.durationMs <= 0)
            return this.dabResponse(400, "durationMs must be a positive integer");
        if (!KEY_CODES.includes(data.keyCode)) return this.dabResponse(400, `Unsupported keyCode ${data.keyCode}`);
        await sleep(data.durationMs);
        return this.pressKey(data.keyCode);
    }

    findVoiceSystem(name) {
        if (!hasText(name)) return {error: this.dabResponse(400, "voiceSystem must be a non-empty string")};
        const voiceSystem = this.voiceSystems.find((system) => system.name === name);
        if (!voiceSystem) return {error: this.dabResponse(400, `Unsupported voice system ${name}`)};
        if (!voiceSystem.enabled) return {error: this.dabResponse(400, `Voice system ${name} is disabled`)};
        return {voiceSystem};
    }

    sendVoiceText = async (data) => {
        if (!hasText(data.requestText)) return this.dabResponse(400, "requestText must be a non-empty string");
        const {error} = this.findVoiceSystem(data.voiceSystem);
        if (error) return error;
        logger.info(`Voice request to ${data.voiceSystem}: ${data.requestText}`);
        return this.dabResponse();
    }

    // Downloads the file and accepts only WAV audio, like a device that cannot decode other formats
    sendVoiceAudio = async (data) => {
        if (!/^https?:\/\//.test(data.fileLocation))
            return this.dabResponse(400, "fileLocation must be an HTTP or HTTPS URL");
        const enabled = this.voiceSystems.find((system) => system.enabled);
        const {error} = this.findVoiceSystem(data.voiceSystem ?? enabled?.name);
        if (error) return error;

        let audio;
        try {
            const response = await fetch(data.fileLocation, {signal: AbortSignal.timeout(8000)});
            if (!response.ok) return this.dabResponse(400, `Could not download ${data.fileLocation}`);
            audio = Buffer.from(await response.arrayBuffer());
        } catch (err) {
            return this.dabResponse(400, `Could not download ${data.fileLocation}: ${err.message}`);
        }
        if (!isWav(audio)) return this.dabResponse(400, "The audio file is not a valid WAV file");
        return this.dabResponse();
    }

    voiceList = async () => {
        return this.dabResponse(200, {voiceSystems: clone(this.voiceSystems)});
    }

    voiceSet = async (data) => {
        const requested = data.voiceSystem;
        if (!requested || !hasText(requested.name) || typeof requested.enabled !== "boolean")
            return this.dabResponse(400, "voiceSystem must have a name and an enabled flag");
        const voiceSystem = this.voiceSystems.find((system) => system.name === requested.name);
        if (!voiceSystem) return this.dabResponse(400, `Unsupported voice system ${requested.name}`);
        voiceSystem.enabled = requested.enabled;
        return this.dabResponse(200, {voiceSystem: {...voiceSystem}});
    }

    startDeviceTelemetry = async (data) => {
        return await this.startDeviceTelemetryImpl(data, async () =>
            ({timestamp: Date.now(), metric: "cpu", value: Math.round(Math.random() * 100)}));
    };

    stopDeviceTelemetry = async () => {
        return await this.stopDeviceTelemetryImpl();
    };

    startAppTelemetry = async (data) => {
        const {error} = this.findApp(data.appId);
        if (error) return error;
        return await this.startAppTelemetryImpl(data, async () =>
            ({timestamp: Date.now(), metric: "memory", value: 100 + Math.round(Math.random() * 50)}));
    };

    stopAppTelemetry = async (data) => {
        return await this.stopAppTelemetryImpl(data);
    };

    healthCheck = async () => {
        return this.dabResponse(200, {healthy: true});
    }

    discovery = async () => {
        return this.dabResponse(200, {deviceId: this.dabDeviceID, ip: this.deviceIP});
    }

    listSystemSettings = async () => {
        return this.dabResponse(200, clone(SETTINGS_CAPABILITIES));
    }

    getSystemSettings = async () => {
        return this.dabResponse(200, clone(this.settings));
    }

    // The request keys and value types are already checked by DabDeviceInterface. This checks the values
    // against the capabilities, and applies all settings or none.
    setSystemSettings = async (data) => {
        for (const [key, value] of Object.entries(data)) {
            const capability = SETTINGS_CAPABILITIES[key];
            if (RANGE_SETTINGS.includes(key) && (value < capability.min || value > capability.max))
                return this.dabResponse(400, `${key} must be between ${capability.min} and ${capability.max}`);
            if (LIST_SETTINGS.includes(key) && !capability.includes(value))
                return this.dabResponse(400, `Unsupported ${key} ${value}`);
            if (key === "outputResolution" && !capability.some((r) =>
                r.width === value.width && r.height === value.height && r.frequency === value.frequency))
                return this.dabResponse(400, "Unsupported outputResolution");
            if (key === "screenSaverTimeout" && value < SETTINGS_CAPABILITIES.screenSaverMinTimeout)
                return this.dabResponse(400,
                    `screenSaverTimeout must be at least ${SETTINGS_CAPABILITIES.screenSaverMinTimeout}`);
        }
        Object.assign(this.settings, clone(data));
        return this.dabResponse(200, clone(data));
    }

    outputImage = async () => {
        return this.dabResponse(200, {outputImage: PNG_DATA_URL});
    }

    contentEntries(entries) {
        return entries.filter((entry) => this.apps.has(entry.appId)).map((entry) => ({...entry, poster: PNG_DATA_URL}));
    }

    searchContent = async (data) => {
        const text = data.searchText.toLowerCase();
        return this.dabResponse(200, {
            entries: this.contentEntries(CONTENT.filter((entry) => entry.title.toLowerCase().includes(text)))
        });
    }

    listContentRecommendations = async () => {
        return this.dabResponse(200, {entries: this.contentEntries(CONTENT)});
    }

    openContent = async (data) => {
        const entry = CONTENT.find((candidate) => candidate.entryId === data.entryId);
        if (!entry) return this.dabResponse(404, `Content ${data.entryId} not found`);
        const {app, error} = this.findApp(entry.appId);
        if (error) return error;
        this.bringToForeground(app);
        return this.dabResponse();
    }
}
