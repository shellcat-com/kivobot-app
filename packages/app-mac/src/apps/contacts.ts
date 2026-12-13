import { object } from "../schema";
import type { MacApp } from "../spec";
import { limit, out, text } from "./fields";

const entry = object({ label: out.string, value: out.string }, ["label", "value"]);

export const contacts: MacApp = {
  id: "contacts",
  name: "Contacts",
  bundle: "/System/Applications/Contacts.app",
  statusScript: "contacts/status.js",
  tools: [
    {
      name: "look_up_person",
      title: "Look up a person",
      description:
        "Finds people in Contacts on this Mac whose name, nickname, or company contains the query. Returns their phone numbers, email addresses, postal addresses, company, job title, and birthday. Bots cannot change Contacts.",
      effect: "read",
      input: object({ query: text("A name, nickname, or company.", 200), limit: limit(10, 25) }, [
        "query",
      ]),
      output: object(
        {
          people: out.list(
            object(
              {
                name: out.string,
                organization: out.stringOrNull,
                jobTitle: out.stringOrNull,
                phones: out.list(entry),
                emails: out.list(entry),
                addresses: out.strings,
                birthday: out.stringOrNull,
              },
              ["name", "organization", "jobTitle", "phones", "emails", "addresses", "birthday"],
            ),
          ),
          more: out.boolean,
        },
        ["people", "more"],
      ),
      script: "contacts/look_up_person.js",
    },
  ],
};
