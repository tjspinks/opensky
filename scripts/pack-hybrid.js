// Build a separate, locally signed app without a release or an update channel.
const { build, Platform, Arch } = require("electron-builder");
if (process.platform !== "darwin" || process.arch !== "arm64")
  throw Error("This build targets Apple silicon.");
const productName = "Opensky Hybrid";
build({
  targets: Platform.MAC.createTarget(["dir"], Arch.arm64),
  publish: "never",
  config: {
    ...require("../package.json").build,
    appId: "app.opensky.hybrid.mac",
    productName,
    extraMetadata: { productName },
    publish: null,
    mac: {
      ...require("../package.json").build.mac,
      identity: "-",
      notarize: false,
      extendInfo: {
        NSMicrophoneUsageDescription:
          "Opensky Hybrid uses your microphone for voice control. GPT-Live shares audio with OpenAI.",
        CFBundleDisplayName: productName,
      },
    },
  },
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
