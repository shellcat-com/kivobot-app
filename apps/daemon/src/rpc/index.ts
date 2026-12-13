import { isRpcMethod, RPC_METHODS, type RpcMethod } from "@kivobot/contracts";
import { recordChanges } from "../changes";
import { handlers as app } from "./app";
import { handlers as approvals } from "./approvals";
import { handlers as apps } from "./apps";
import { handlers as attention } from "./attention";
import { handlers as bots } from "./bots";
import { handlers as changes } from "./changes";
import { handlers as chat } from "./chat";
import { handlers as connections } from "./connections";
import { handlers as data } from "./data";
import { handlers as diagnostics } from "./diagnostics";
import { handlers as groups } from "./groups";
import { handlers as handoff } from "./handoff";
import { handlers as helpers } from "./helpers";
import { handlers as memory } from "./memory";
import { handlers as pages } from "./pages";
import { handlers as questions } from "./questions";
import { handlers as routines } from "./routines";
import { handlers as rules } from "./rules";
import { handlers as runs } from "./runs";
import { handlers as screen } from "./screen";
import { handlers as search } from "./search";
import { handlers as shares } from "./shares";
import { handlers as skills } from "./skills";
import { handlers as snapshots } from "./snapshots";
import { handlers as team } from "./team";
import { handlers as templates } from "./templates";
import { handlers as terminal } from "./terminal";
import { handlers as themes } from "./themes";
import type { Handler, HandlerMap } from "./types";
import { handlers as updates } from "./updates";
import { handlers as usage } from "./usage";
import { handlers as webSearch } from "./webSearch";
import { handlers as workflows } from "./workflows";
import { handlers as workspace } from "./workspace";

/**
 * Every handler file. A file owns its methods. Each method of the RPC table must have
 * exactly one handler, or the daemon refuses to start.
 */
export const HANDLER_FILES: Record<string, HandlerMap> = {
  app,
  approvals,
  apps,
  attention,
  bots,
  changes,
  chat,
  connections,
  data,
  diagnostics,
  groups,
  handoff,
  helpers,
  memory,
  pages,
  questions,
  routines,
  rules,
  runs,
  screen,
  search,
  shares,
  skills,
  snapshots,
  team,
  templates,
  terminal,
  themes,
  updates,
  usage,
  webSearch,
  workflows,
  workspace,
};

export function buildHandlers(
  files: Record<string, HandlerMap> = HANDLER_FILES,
): Map<RpcMethod, Handler<RpcMethod>> {
  const out = new Map<RpcMethod, Handler<RpcMethod>>();
  const owner = new Map<string, string>();
  for (const [file, map] of Object.entries(files)) {
    for (const [method, handler] of Object.entries(map)) {
      if (!isRpcMethod(method))
        throw new Error(`rpc/${file}.ts has a handler for unknown method ${method}`);
      const previous = owner.get(method);
      if (previous)
        throw new Error(`${method} has handlers in rpc/${previous}.ts and rpc/${file}.ts`);
      owner.set(method, file);
      out.set(method, handler as Handler<RpcMethod>);
    }
  }
  const missing = RPC_METHODS.filter((m) => !out.has(m));
  if (missing.length > 0) throw new Error(`No handler for ${missing.join(", ")}`);
  // Bot settings, memory, routines, and removed providers get Undo (T39).
  return recordChanges(out);
}

export {
  type Handler,
  type HandlerMap,
  notImplemented,
  type RpcContext,
  RpcFailure,
} from "./types";
