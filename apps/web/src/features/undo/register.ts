import { registerNoteRenderer } from "../chat/registry";
import { FilesChangedNote } from "./FilesChangedNote";

// Loaded by the shell's loadFeatures before the first render (T39): the file-changes note
// with Undo and Redo. The Undo notice is drawn by App, Recent changes by the Data pane.

registerNoteRenderer("files_changed", FilesChangedNote);
