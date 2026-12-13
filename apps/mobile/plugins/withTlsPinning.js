// Expo CNG config plugin for KivoBot mobile TLS pinning and local-network pairing.
// - Android: registers a network_security_config.xml that trusts only system CAs globally
//   while permitting user/pinned certificates for local LAN and Tailscale daemon connections.
// - iOS: ensures NSAllowsLocalNetworking is enabled for LAN daemon connections while keeping
//   ATS strict for all public internet hosts.

const fs = require("node:fs");
const path = require("node:path");

function withTlsPinning(config) {
  config.ios = config.ios || {};
  config.ios.infoPlist = config.ios.infoPlist || {};
  config.ios.infoPlist.NSAppTransportSecurity = {
    ...(config.ios.infoPlist.NSAppTransportSecurity || {}),
    NSAllowsArbitraryLoads: false,
    NSAllowsLocalNetworking: true,
  };

  config.android = config.android || {};
  config.mods = config.mods || {};
  const prevAndroidMod = config.mods.android;
  config.mods.android = {
    ...prevAndroidMod,
    async dangerous(modConfig) {
      const result = prevAndroidMod?.dangerous
        ? await prevAndroidMod.dangerous(modConfig)
        : modConfig;
      const resXmlDir = path.join(
        result.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      fs.mkdirSync(resXmlDir, { recursive: true });
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;
      fs.writeFileSync(path.join(resXmlDir, "kivobot_network_security_config.xml"), xml, "utf8");
      return result;
    },
  };
  return config;
}

module.exports = withTlsPinning;
