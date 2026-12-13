import { object } from "../schema";
import type { MacApp } from "../spec";
import { id, limit, optionalText, out, text } from "./fields";

const noteSummary = object(
  { id: out.string, title: out.string, folder: out.string, modified: out.stringOrNull },
  ["id", "title", "folder", "modified"],
);

export const notes: MacApp = {
  id: "notes",
  name: "Notes",
  bundle: "/System/Applications/Notes.app",
  statusScript: "notes/status.js",
  tools: [
    {
      name: "search_notes",
      title: "Search notes",
      description:
        "Finds notes in Notes on this Mac whose title or text contains the query, newest first. Returns each note's id, title, folder, and when it last changed. Locked notes are not searched.",
      effect: "read",
      input: object({ query: text("The words to look for.", 200), limit: limit(20, 50) }, [
        "query",
      ]),
      output: object({ notes: out.list(noteSummary), more: out.boolean }, ["notes", "more"]),
      script: "notes/search_notes.js",
    },
    {
      name: "read_note",
      title: "Read a note",
      description:
        "Reads one note from Notes on this Mac as plain text. Takes an id from Search notes. Text over 50,000 characters is cut. Locked notes cannot be read.",
      effect: "read",
      input: object({ id: id("The note's id, from Search notes.") }, ["id"]),
      output: object(
        {
          id: out.string,
          title: out.string,
          folder: out.string,
          created: out.stringOrNull,
          modified: out.stringOrNull,
          text: out.string,
          truncated: out.boolean,
        },
        ["id", "title", "folder", "created", "modified", "text", "truncated"],
      ),
      script: "notes/read_note.js",
    },
    {
      name: "create_note",
      title: "Create a note",
      description:
        "Creates a note in Notes on this Mac. The title becomes the first line. Without a folder, the note goes in the default folder.",
      effect: "change",
      input: object(
        {
          title: text("The note's title.", 500),
          text: optionalText("The note's text, as plain text.", 100_000),
          folder: text("The name of an existing folder in Notes.", 200),
        },
        ["title"],
      ),
      output: object({ id: out.string, title: out.string, folder: out.string }, [
        "id",
        "title",
        "folder",
      ]),
      script: "notes/create_note.js",
    },
    {
      name: "add_to_note",
      title: "Add to a note",
      description:
        "Adds plain text to the end of a note in Notes on this Mac. Takes an id from Search notes. Notes rewrites the note, so checklists and tables in it can lose their format.",
      effect: "change",
      input: object(
        {
          id: id("The note's id, from Search notes."),
          text: text("The text to add, as plain text.", 100_000),
        },
        ["id", "text"],
      ),
      output: object({ id: out.string, title: out.string, modified: out.stringOrNull }, [
        "id",
        "title",
        "modified",
      ]),
      script: "notes/add_to_note.js",
    },
    {
      name: "delete_note",
      title: "Delete a note",
      description:
        "Deletes a note in Notes on this Mac. Takes an id from Search notes. Notes keeps it in Recently Deleted for 30 days. KivoBot always asks the user first, and this cannot be set to Always allow.",
      effect: "change",
      alwaysAsk: true,
      input: object({ id: id("The note's id, from Search notes.") }, ["id"]),
      output: object({ deleted: out.boolean, id: out.string, title: out.string }, [
        "deleted",
        "id",
        "title",
      ]),
      script: "notes/delete_note.js",
    },
  ],
};
