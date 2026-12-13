// Copy for the team board (T18, master plan 4.16 and 5.2).

const board = {
  title: "Team board",
  close: "Close team board",
  regionLabel: "{column}, {count}",
  columns: {
    needs_you: "Needs you",
    working: "Working",
    waiting: "Waiting",
    done: "Done today",
  },
  columnEmpty: {
    needs_you: "Nothing needs you",
    working: "No bot is working",
    waiting: "Nothing is queued",
    done: "Nothing finished today",
  },
  loading: "Loading the team board",
  empty: "Nothing running. Your bots are idle",
  error: "Could not load the team board: {reason}",
  retry: "Retry",
  offline: "Reconnecting. The board shows the last known state",
  pauseAll: "Pause all",
  pauseAllHelp: "No new run starts while this is on",
  couldNotPause: "Could not change Pause all: {reason}",
  pausedBanner: "Pause all is on. No new run starts. Runs already working go on.",
  resume: "Turn off",
  pausedMark: "Paused",
  pausedMarkLabel: "Pause all is on",
  stopAll: "Stop all",
  stopAllNone: "Nothing is running",
  stopAllTitle: "Stop {count} runs?",
  stopAllTitleOne: "Stop 1 run?",
  stopAllBody:
    "Every run that is working now stops, including runs that wait for you. Queued runs stay under Waiting.",
  stopAllConfirm: "Stop {count} runs",
  stopAllConfirmOne: "Stop 1 run",
  stopAllCancel: "Cancel",
  stopAllDone: "Stopped {count} runs",
  stopAllDoneOne: "Stopped 1 run",
  couldNotStopAll: "Could not stop the runs: {reason}",
  cap: "{count} runs at once",
  capOne: "1 run at once",
  capChange: "Change how many runs can work at once",
  stop: "Stop",
  stopLabel: "Stop {name}",
  stopHelperLabel: "Stop this helper of {name}",
  couldNotStop: "Could not stop: {reason}",
  openCard: "Open {name}'s chat",
  source: {
    user: "From you",
    routine: "Routine: {name}",
    routineUnknown: "From a routine",
    peer: "Asked by {name}",
    peerUnknown: "Asked by another bot",
    reply: "A reply from another bot",
    handoff: "Handed off",
    system: "From KivoBot",
    helper: "Helper of {name} · {model}",
    helperNoModel: "Helper of {name}",
    defaultModel: "default model",
  },
  noTitle: "No request text",
  time: {
    running: "Running {duration}",
    queued: "Queued {duration}",
    waitingForYou: "Waiting for you {duration}",
    withBot: "{name} is answering",
    completed: "Finished {time}",
    failed: "Failed {time}",
    cancelled: "Stopped {time}",
    interrupted: "Interrupted {time}",
    expired: "Expired {time}",
  },
  reason: {
    interrupted: "KivoBot restarted during this run",
    expired: "The card timed out",
    unknown: "No reason was given",
  },
  queuedPaused: "Starts when Pause all is off",
  announceNeedsYou: "{name} needs you: {title}",
  helpers: "Helpers of this run",
};

export default board;

declare module "./en" {
  interface CopyBook {
    board: typeof board;
  }
}
