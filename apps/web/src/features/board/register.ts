import { t } from "../../copy/en";
import { registerCommands } from "../shell/commands";
import { registerSlot } from "../shell/slots";
import { shell } from "../shell/store";
import { PausedMark } from "./PauseAllSwitch";
import { TeamBoard } from "./TeamBoard";
import { useBoardUi } from "./ui";

// Loaded by the shell's loadFeatures before the first render (T09's registry). The board
// fills the "board" slot, which mod+B opens. The shell's palette already lists "Team board"
// and "Pause all" once this slot is filled; the board adds "Stop all", which opens the
// board and its confirm step. The roster's header gets the "Paused" mark.

registerSlot("board", TeamBoard);
registerSlot("rosterHeaderMark", PausedMark);

registerCommands("board", () => [
  {
    id: "stop-all",
    group: "actions",
    label: t("board.stopAll"),
    keywords: ["stop", "every run", "team board"],
    needsDaemon: true,
    run: () => {
      shell().setBoard(true);
      useBoardUi.getState().setStopAll(true);
    },
  },
]);
