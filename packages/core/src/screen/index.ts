// @kivobot/core/screen: the rules of a browser per bot (M2, T42) and the port the browser
// tools reach the daemon's screen manager through.

export {
  type AddressKind,
  type ApprovedSite,
  approves,
  characters,
  decideVisit,
  hostKey,
  isLocal,
  PASSWORD_SAFE_KEYS,
  passwordCard,
  requestAllowed,
  type ScreenCard,
  type Site,
  shapeRefusal,
  siteCard,
  siteOf,
  sitesForConnection,
  type VisitDecision,
} from "./policy";
export {
  attachScreenPort,
  type BrowserAction,
  type CardAnswer,
  type ScreenHooks,
  type ScreenPort,
  type ScreenResult,
  screenPortOf,
} from "./port";
