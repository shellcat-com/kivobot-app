// Copy for skills (M2, T43): Settings → Skills, the skill editor, and the Skills part of a
// bot's details.

const skills = {
  nav: "Skills",
  title: "Skills",
  help: "Know-how a bot can load when a task fits. A bot sees only the skills you switch on for it, in its details.",
  newSkill: "New skill",
  addSkill: "Add skill",
  addFile: "From a Markdown file",
  addFolder: "From a folder",
  adding: "Adding",
  added: 'Added "{name}".',
  addFailed: "Could not add the skill. {reason}",
  readFailed: "Could not read those files.",
  tooMany: "A skill can hold SKILL.md and at most {max} other files.",
  tooBig: "A skill can be at most {kb} KB in all.",
  empty: "No skills yet.",
  loading: "Loading skills",
  loadFailed: "Could not load skills. {reason}",
  retry: "Try again",
  starter: "Starter",
  files: "{count} files",
  oneFile: "1 file",
  usedBy: "On for {count} bots",
  usedByOne: "On for 1 bot",
  edit: "Edit",
  editLabel: "Edit {name}",
  rowHelp: "{description}",
  editor: {
    newTitle: "New skill",
    editTitle: "Edit skill",
    description: "A name, one line that tells a bot when to use it, then the instructions.",
    name: "Name",
    namePlaceholder: "Meeting notes",
    summary: "One-line description",
    summaryPlaceholder: "Turn meeting notes into a list of actions with owners.",
    summaryHelp: "Bots read this line to decide when to load the skill.",
    instructions: "Instructions",
    instructionsPlaceholder: "Write the steps in Markdown.",
    instructionsHelp: "At most 50 KB. Nothing in a skill is run; a bot reads it.",
    tooLong: "This is larger than 50 KB. Make it shorter.",
    filesNote: "This skill also holds {files}. They stay as they are.",
    save: "Save skill",
    saving: "Saving",
    cancel: "Cancel",
    delete: "Delete skill",
    confirmDelete: "Delete for good",
    deleteHelp: "This deletes the skill's folder and switches it off for every bot.",
    deleted: 'Deleted "{name}".',
    failed: "Could not save. {reason}",
    loadFailed: "Could not open the skill. {reason}",
    needName: "Give the skill a name.",
    needSummary: "Add a one-line description.",
  },
  bot: {
    title: "Skills",
    help: "Skills {name} may load. All are off until you switch one on.",
    none: "There are no skills in the library yet.",
    open: "Open Skills",
    toggle: "Let {name} use {skill}",
    failed: "Could not change the skills. {reason}",
  },
  commands: {
    open: "Open skills",
    create: "New skill",
  },
};

export default skills;

declare module "./en" {
  interface CopyBook {
    skills: typeof skills;
  }
}
