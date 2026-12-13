import type { Scenario } from "../scenario";
import { approval } from "./approval";
import { noImages } from "./attachments";
import { browser } from "./browser";
import { chart } from "./chart";
import { choices } from "./choices";
import { crash } from "./crash";
import { cost, files } from "./files";
import { hello } from "./hello";
import { helpers } from "./helpers";
import { limits } from "./limits";
import { long } from "./long";
import { pages } from "./pages";
import { peer } from "./peer";
import { plan } from "./plan";
import { progress } from "./progress";
import { question } from "./question";
import { rateLimit } from "./rate-limit";
import { reply } from "./reply";
import { sources } from "./sources";
import { tools } from "./tools";

// The mock scenarios of master plan 6.4. To add one, write one file in this folder and
// add it to this list.
export const scenarios: readonly Scenario[] = [
  hello,
  tools,
  approval,
  question,
  long,
  crash,
  rateLimit,
  peer,
  plan,
  helpers,
  limits,
  noImages,
  files,
  cost,
  browser,
  reply,
  pages,
  sources,
  progress,
  choices,
  chart,
];
