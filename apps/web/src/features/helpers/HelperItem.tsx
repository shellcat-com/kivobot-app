import type { ItemRendererProps } from "../chat";
import { HelperBlock } from "./HelperBlock";
import { VerdictBlock } from "./VerdictBlock";

/** The chat's renderer for `helper` items: a second opinion is a verdict, else a helper block. */
export function HelperItemRow(props: ItemRendererProps<"helper">) {
  return props.item.aboutItemId ? <VerdictBlock {...props} /> : <HelperBlock {...props} />;
}
