import { registerMessageAddOn } from "../chat/registry";
import { SourcesRow } from "./SourcesRow";

// Loaded by the shell's loadFeatures before the first render (M2, T52): the Sources row under
// the last reply of a run.

registerMessageAddOn({ id: "sources", order: 10, Component: SourcesRow });
