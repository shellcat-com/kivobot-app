import cronstrue from "cronstrue";

/** A routine's cron in words, such as "At 09:00 AM, Monday through Friday". */
export function scheduleWords(cron: string): string {
  try {
    return cronstrue.toString(cron, { use24HourTimeFormat: false });
  } catch {
    return cron;
  }
}
