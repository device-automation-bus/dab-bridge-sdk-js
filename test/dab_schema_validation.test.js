import {
  validateContentRecommendationsResponse,
  validateDeviceInfoResponse,
  validateOpenContentRequest,
  validateSearchContentRequest,
  validateSearchContentResponse,
  validateSystemSettingsGetResponse,
  validateSystemSettingsListResponse,
  validateSetSystemSettingsRequest
} from "../src/interface/dab_validation.js";

describe("DAB 2.1 settings schema validation", () => {
  test("system/settings/list accepts DAB 2.1 supported settings response", () => {
    const response = {
      status: 200,
      brightness: { min: 0, max: 100 },
      contrast: { min: 0, max: 100 },
      timeZone: ["Europe/Helsinki", "UTC"],
      screenSaver: true,
      screenSaverMinTimeout: 5,
      personalizedAds: true,
      highContrastText: true,
      identifierForAdvertising: true
    };

    expect(validateSystemSettingsListResponse(response)).toBeNull();
  });

  test("system/settings/get accepts DAB 2.1 current values", () => {
    const response = {
      status: 200,
      brightness: 50,
      contrast: 55,
      timeZone: "Europe/Helsinki",
      screenSaver: true,
      screenSaverTimeout: 120,
      personalizedAds: false,
      highContrastText: true,
      identifierForAdvertising: "8f3f6ee0-b7d5-4e11-a7c6-037fe4f5f0db"
    };

    expect(validateSystemSettingsGetResponse(response)).toBeNull();
  });

  test("system/settings/set accepts valid fields and value types", () => {
    const request = {
      brightness: 80,
      contrast: 40,
      personalizedAds: true,
      highContrastText: false,
      screenSaver: true,
      screenSaverTimeout: 300,
      identifierForAdvertising: "38400000-8cf0-11bd-b23e-10b96e40000d"
    };

    expect(validateSetSystemSettingsRequest(request)).toBeNull();
  });

  test("system/settings/set rejects unknown setting names", () => {
    expect(validateSetSystemSettingsRequest({ unknownSetting: true })).toMatch(/unsupported/i);
  });

  test("system/settings/set rejects invalid value types", () => {
    expect(validateSetSystemSettingsRequest({ brightness: "high" })).toMatch(/invalid value/i);
  });

  test("error responses do not require success-only setting fields", () => {
    expect(validateSystemSettingsGetResponse({ status: 400, error: "bad request" })).toBeNull();
    expect(validateSystemSettingsListResponse({ status: 500, error: "internal" })).toBeNull();
  });

  test("existing DAB 2.0 settings behavior remains backward compatible", () => {
    const legacyRequest = {
      language: "en-US",
      audioVolume: 12,
      mute: false
    };
    expect(validateSetSystemSettingsRequest(legacyRequest)).toBeNull();
  });

  test("outputResolution uses the OutputResolution object", () => {
    const uhd = { width: 3840, height: 2160, frequency: 59.94 };
    expect(validateSetSystemSettingsRequest({ outputResolution: uhd })).toBeNull();
    expect(validateSystemSettingsGetResponse({ status: 200, outputResolution: uhd })).toBeNull();
    expect(validateSystemSettingsListResponse({ status: 200, outputResolution: [uhd] })).toBeNull();

    expect(validateSetSystemSettingsRequest({ outputResolution: "3840x2160" })).toMatch(/invalid value/i);
    expect(validateSetSystemSettingsRequest({ outputResolution: { width: 3840, height: 2160 } })).toMatch(/invalid value/i);
    expect(validateSystemSettingsListResponse({ status: 200, outputResolution: ["2160p"] })).toMatch(/outputResolution/);
  });

  // Sample responses from the DAB 2.1 spec
  const specListResponse = {
    status: 200,
    language: ["en-US", "es"],
    outputResolution: [{ width: 3840, height: 2160, frequency: 60 }, { width: 1920, height: 1080, frequency: 60 }],
    memc: false,
    cec: true,
    lowLatencyMode: true,
    matchContentFrameRate: ["EnabledAlways", "EnabledSeamlessOnly", "Disabled"],
    hdrOutputMode: ["AlwaysHdr", "HdrOnPlayback", "DisableHdr"],
    pictureMode: ["Standard", "Dynamic", "Movie"],
    brightness: { min: 1, max: 100 },
    contrast: { min: 0, max: 50 },
    audioOutputMode: ["Stereo", "Auto"],
    audioOutputSource: ["HDMI", "Optical"],
    videoInputSource: [],
    audioVolume: { min: 0, max: 100 },
    mute: false,
    timeZone: ["America/New_York", "America/Los_Angeles", "Europe/London", "Asia/Tokyo"],
    textToSpeech: true,
    screenSaver: true,
    screenSaverMinTimeout: 5,
    personalizedAds: true,
    highContrastText: true,
    identifierForAdvertising: true
  };

  const specGetResponse = {
    status: 200,
    language: "en-US",
    outputResolution: { width: 3840, height: 2160, frequency: 60 },
    memc: false,
    cec: true,
    lowLatencyMode: true,
    matchContentFrameRate: "EnabledSeamlessOnly",
    hdrOutputMode: "AlwaysHdr",
    pictureMode: "Standard",
    brightness: 55,
    contrast: 50,
    audioOutputMode: "Auto",
    audioOutputSource: "HDMI",
    videoInputSource: "HDMI1",
    audioVolume: 20,
    mute: false,
    timeZone: "America/Los_Angeles",
    textToSpeech: true,
    screenSaver: true,
    screenSaverTimeout: 600,
    personalizedAds: true,
    highContrastText: false,
    identifierForAdvertising: "38400000-8cf0-11bd-b23e-10b96e40000d"
  };

  test("spec sample responses are accepted", () => {
    expect(validateSystemSettingsListResponse(specListResponse)).toBeNull();
    expect(validateSystemSettingsGetResponse(specGetResponse)).toBeNull();
  });

  test("system/settings/list carries screenSaverMinTimeout, at most 60", () => {
    expect(validateSystemSettingsListResponse({ status: 200, screenSaverMinTimeout: 60 })).toBeNull();
    expect(validateSystemSettingsListResponse({ status: 200, screenSaverMinTimeout: 61 })).toMatch(/screenSaverMinTimeout/);
    expect(validateSystemSettingsListResponse({ status: 200, screenSaverTimeout: { min: 10, max: 600 } }))
      .toMatch(/screenSaverTimeout/);
  });

  test.each([
    ["brightness", true],
    ["contrast", false],
    ["timeZone", true],
    ["audioOutputSource", ["Bluetooth"]],
    ["pictureMode", ["Vivid"]]
  ])("system/settings/list rejects %s: %j", (key, value) => {
    expect(validateSystemSettingsListResponse({ status: 200, [key]: value })).toMatch(new RegExp(key));
  });

  test("enum settings accept the DAB 2.1 values only", () => {
    expect(validateSetSystemSettingsRequest({ audioOutputSource: "WirelessSpeakers" })).toBeNull();
    expect(validateSetSystemSettingsRequest({ videoInputSource: "USB" })).toBeNull();
    expect(validateSystemSettingsListResponse({ status: 200, videoInputSource: ["USB", "HDMI1"] })).toBeNull();

    expect(validateSetSystemSettingsRequest({ audioOutputSource: "Bluetooth" })).toMatch(/invalid value/i);
    expect(validateSetSystemSettingsRequest({ hdrOutputMode: "Always" })).toMatch(/invalid value/i);
    expect(validateSystemSettingsGetResponse({ status: 200, matchContentFrameRate: "Enabled" }))
      .toMatch(/matchContentFrameRate/);
  });

  test("identifierForAdvertising is a string in get and set", () => {
    expect(validateSetSystemSettingsRequest({ identifierForAdvertising: null })).toMatch(/invalid value/i);
    expect(validateSystemSettingsGetResponse({ status: 200, identifierForAdvertising: true }))
      .toMatch(/identifierForAdvertising/);
  });
});

describe("DAB 2.1 content schema validation", () => {
  const validEntry = {
    entryId: "entry-1",
    appId: "YouTube",
    title: "My Video",
    poster: "data:image/png;base64,AAAA",
    categories: ["Video", "Trending"]
  };

  test("content/search request validates required fields", () => {
    expect(validateSearchContentRequest({ searchText: "home" })).toBeNull();
  });

  test("content/search rejects invalid request shape", () => {
    expect(validateSearchContentRequest({ query: "home" })).toContain("searchText");
  });

  test("content/search response validates entries array", () => {
    expect(validateSearchContentResponse({ status: 200, entries: [validEntry] })).toBeNull();
  });

  test("content/recommendations response validates entries array", () => {
    expect(validateContentRecommendationsResponse({ status: 200, entries: [validEntry] })).toBeNull();
  });

  test("content/open request validates required fields", () => {
    expect(validateOpenContentRequest({ entryId: "abc" })).toBeNull();
  });

  test("content/open requires entryId", () => {
    expect(validateOpenContentRequest({ contentId: "abc" })).toContain("entryId");
  });

  test("invalid ContentEntry is rejected", () => {
    const invalidEntry = { ...validEntry };
    delete invalidEntry.poster;
    expect(validateSearchContentResponse({ status: 200, entries: [invalidEntry] })).toContain("poster");
  });

  test("invalid ContentCategory is rejected", () => {
    const invalidCategoryEntry = { ...validEntry, categories: ["NotRealCategory"] };
    expect(validateSearchContentResponse({ status: 200, entries: [invalidCategoryEntry] })).toContain("Unsupported content category");
  });

  test("error responses do not require entries", () => {
    expect(validateSearchContentResponse({ status: 400, error: "bad request" })).toBeNull();
    expect(validateContentRecommendationsResponse({ status: 500, error: "internal" })).toBeNull();
  });

  test("existing non-content operations are not affected", () => {
    expect(validateSetSystemSettingsRequest({ mute: true })).toBeNull();
  });
});

describe("device/info validation", () => {
  test("does not check identifierForAdvertising, which is not part of device/info", () => {
    expect(validateDeviceInfoResponse({ status: 200, identifierForAdvertising: "" })).toBeNull();
  });
});
