import type { BillingKind, Connection, ModelInfo } from "@kivobot/contracts";
import { MOCK_DEFINITIONS } from "@kivobot/engine-kit/mock";
import type { HelperModelSource } from "./service";

// A model source for tests: the mock connections' models, with the short list and billing
// rules of T10 in their simplest form. The daemon uses `@kivobot/connections` instead.

const BILLING: Record<BillingKind, string> = {
  plan: "Uses your plan limits",
  api_key: "Billed per token to your API key",
  free: "Free model. The provider may keep or train on prompts",
  local: "Runs on this Mac. Nothing leaves it",
  unknown: "Check the provider for pricing",
};

export interface FakeHelperModels extends HelperModelSource {
  /** Model lists by connection id. Change them in a test. */
  lists: Map<string, ModelInfo[]>;
  /** Connection ids whose list read throws. */
  failing: Set<string>;
}

export function fakeHelperModels(extra: Record<string, ModelInfo[]> = {}): FakeHelperModels {
  const lists = new Map<string, ModelInfo[]>();
  for (const def of MOCK_DEFINITIONS)
    lists.set(
      def.id,
      def.models.map((m) => ({ ...m })),
    );
  for (const [id, models] of Object.entries(extra)) lists.set(id, models);
  const failing = new Set<string>();
  const read = async (connectionId: string): Promise<ModelInfo[]> => {
    if (failing.has(connectionId)) throw new Error("The model list could not be read.");
    return lists.get(connectionId) ?? [];
  };
  return {
    lists,
    failing,
    list: read,
    async shortList(connectionId, search) {
      const visible = (await read(connectionId)).filter((m) => !m.hidden);
      const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const picked =
        words.length > 0
          ? visible.filter((m) =>
              words.every((w) => `${m.id} ${m.label}`.toLowerCase().includes(w)),
            )
          : [
              ...visible.filter((m) => m.favorite),
              ...visible.filter((m) => m.isDefault && !m.favorite),
            ];
      const chosen = picked.slice(0, 8);
      return { models: chosen, more: visible.length - chosen.length };
    },
    billing(connection: Connection, model: ModelInfo | null) {
      let kind: BillingKind = connection.billing;
      if (model?.tags.includes("free")) kind = "free";
      else if (model?.tags.includes("local")) kind = "local";
      return { kind, text: BILLING[kind] };
    },
  };
}

/** A model row for tests. */
export function testModel(id: string, options: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    label: id,
    efforts: [],
    defaultEffort: null,
    isDefault: false,
    tags: [],
    note: null,
    favorite: false,
    hidden: false,
    ...options,
  };
}
