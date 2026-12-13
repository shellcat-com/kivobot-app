// The This Mac apps and their tools (master plan 4.17).

import type { MacApp } from "../spec";
import { calendar } from "./calendar";
import { contacts } from "./contacts";
import { mail } from "./mail";
import { messages } from "./messages";
import { notes } from "./notes";
import { reminders } from "./reminders";

export { calendar, contacts, mail, messages, notes, reminders };

export const MAC_APPS: readonly MacApp[] = [notes, reminders, calendar, contacts, mail, messages];
