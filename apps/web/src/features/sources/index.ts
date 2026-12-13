// Sources as chips (M2, T52): where a run's answer came from, under its last reply.
// register.ts adds the row to the chat as a message add-on.

export {
  displayHost,
  linksInReply,
  linksInText,
  MAX_SOURCES,
  type Source,
  sourcesOf,
  webToolOf,
  webUrl,
} from "./extract";
export { SiteIcon, siteIconUrl } from "./SiteIcon";
export { CHIPS, SourcesList, SourcesRow } from "./SourcesRow";
export { selectSources } from "./select";
