// The apps gateway (master plan 4.17): KivoBot as a client of other MCP servers, with
// sign-in, tool levels, and the app catalogue. Nothing here is a tool for bots: T20 builds
// those on top of `AppGateway`.

export {
  APP_CATEGORIES,
  type AppCategory,
  availabilityOf,
  CATALOG,
  type CatalogApp,
  catalogApp,
  hostOf,
  MAC_APP_IDS,
  type SignInMethod,
} from "./catalog";
export { defaultLevelFor, effectFromHints, nextLevel, type ToolHints } from "./effects";
export {
  AppGateway,
  type AppGatewayOptions,
  type ClientFileInfo,
  type ConnectResult,
  type CustomAppInput,
  checkServerUrl,
  type GatewayHub,
  type RegistrySource,
  type SignInCallback,
  type SignInResult,
} from "./gateway";
export {
  contentText,
  DEFAULT_BACKOFF_MS,
  DEFAULT_CALL_TIMEOUT_MS,
  textResult,
} from "./mcp-provider";
export {
  CLIENT_FILE_PATH,
  CLIENT_FILE_REDIRECT,
  clientDocument,
  clientDocumentText,
} from "./oauth/client-file";
export {
  KEYCHAIN_SERVICE,
  keychainSecretStore,
  type MemorySecretStore,
  memorySecretStore,
  NO_SECRET_TOOL,
  type SecretCommandRunner,
  type SecretStore,
  secretNames,
  secretToolSecretStore,
  systemSecretStore,
  unavailableSecretStore,
  windowsVaultSecretStore,
} from "./secrets";
export { REDACTED, SecretFilter } from "./secrets/filter";
export {
  type AppCallResult,
  type AppContent,
  AppGatewayError,
  type AppGatewayErrorCode,
  type AppProvider,
  type AppToolDescriptor,
  type GatewayTool,
  type JsonSchema,
  type ProviderStatus,
} from "./types";
export {
  type AddressClass,
  type AddressOptions,
  type AddressUse,
  checkAddress,
  classifyIp,
  guardedFetch,
  pinnedFetch,
} from "./upstream/address";
export { splitCommand } from "./upstream/command";
