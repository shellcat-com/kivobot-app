// One sample call for each Mac tool: what a bot sends, what the script must receive after
// defaults, and a result the script could print.

export interface ToolSample {
  input: Record<string, unknown>;
  /** The script's input: the bot's input with defaults filled and bare dates made local. */
  sent: Record<string, unknown>;
  result: Record<string, unknown>;
}

export const SAMPLES: Record<string, Record<string, ToolSample>> = {
  notes: {
    search_notes: {
      input: { query: "groceries" },
      sent: { query: "groceries", limit: 20 },
      result: {
        notes: [
          {
            id: "x-coredata://A/ICNote/p1",
            title: "Groceries",
            folder: "Notes",
            modified: "2026-11-20T09:15:00+01:00",
          },
        ],
        more: false,
      },
    },
    read_note: {
      input: { id: "x-coredata://A/ICNote/p1" },
      sent: { id: "x-coredata://A/ICNote/p1" },
      result: {
        id: "x-coredata://A/ICNote/p1",
        title: "Groceries",
        folder: "Notes",
        created: "2026-11-01T08:00:00+01:00",
        modified: "2026-11-20T09:15:00+01:00",
        text: "Groceries\nMilk\nBread",
        truncated: false,
      },
    },
    create_note: {
      input: { title: "Trip", text: "Pack a coat.", folder: "Travel" },
      sent: { title: "Trip", text: "Pack a coat.", folder: "Travel" },
      result: { id: "x-coredata://A/ICNote/p2", title: "Trip", folder: "Travel" },
    },
    add_to_note: {
      input: { id: "x-coredata://A/ICNote/p1", text: "Eggs" },
      sent: { id: "x-coredata://A/ICNote/p1", text: "Eggs" },
      result: { id: "x-coredata://A/ICNote/p1", title: "Groceries", modified: null },
    },
    delete_note: {
      input: { id: "x-coredata://A/ICNote/p1" },
      sent: { id: "x-coredata://A/ICNote/p1" },
      result: { deleted: true, id: "x-coredata://A/ICNote/p1", title: "Groceries" },
    },
  },
  reminders: {
    list_reminders: {
      input: { list: "Home" },
      sent: { list: "Home", includeCompleted: false, limit: 50 },
      result: {
        reminders: [
          {
            id: "x-apple-reminder://R1",
            title: "Call the plumber",
            list: "Home",
            due: "2026-11-24T10:00:00+01:00",
            allDay: false,
            completed: false,
            notes: null,
          },
        ],
        more: false,
      },
    },
    add_reminder: {
      input: { title: "Pay rent", due: "2026-12-01", allDay: true },
      sent: { title: "Pay rent", due: "2026-12-01T00:00:00", allDay: true },
      result: {
        id: "x-apple-reminder://R2",
        title: "Pay rent",
        list: "Reminders",
        due: "2026-12-01T00:00:00+01:00",
      },
    },
    complete_reminder: {
      input: { id: "x-apple-reminder://R1" },
      sent: { id: "x-apple-reminder://R1" },
      result: { id: "x-apple-reminder://R1", title: "Call the plumber", completed: true },
    },
    delete_reminder: {
      input: { id: "x-apple-reminder://R1" },
      sent: { id: "x-apple-reminder://R1" },
      result: { deleted: true, id: "x-apple-reminder://R1", title: "Call the plumber" },
    },
  },
  calendar: {
    list_events: {
      input: { start: "2026-11-24", end: "2026-11-25T00:00" },
      sent: { start: "2026-11-24T00:00:00", end: "2026-11-25T00:00", limit: 100 },
      result: {
        events: [
          {
            id: "E1",
            calendar: "Work",
            title: "Stand-up",
            start: "2026-11-24T09:30:00+01:00",
            end: "2026-11-24T09:45:00+01:00",
            allDay: false,
            location: null,
            repeats: true,
          },
        ],
        more: false,
      },
    },
    add_event: {
      input: {
        title: "Dentist",
        start: "2026-11-26T15:00",
        end: "2026-11-26T16:00",
        location: "Main Street 4",
      },
      sent: {
        title: "Dentist",
        start: "2026-11-26T15:00",
        end: "2026-11-26T16:00",
        location: "Main Street 4",
        allDay: false,
      },
      result: {
        id: "E2",
        calendar: "Home",
        title: "Dentist",
        start: "2026-11-26T15:00:00+01:00",
        end: "2026-11-26T16:00:00+01:00",
        allDay: false,
      },
    },
    change_event: {
      input: {
        id: "E2",
        calendar: "Home",
        occurrence: "2026-11-26T15:00",
        title: "Dentist (moved)",
        start: "2026-11-26T16:00",
      },
      sent: {
        id: "E2",
        calendar: "Home",
        occurrence: "2026-11-26T15:00",
        span: "this",
        title: "Dentist (moved)",
        start: "2026-11-26T16:00",
      },
      result: {
        id: "E2",
        calendar: "Home",
        title: "Dentist (moved)",
        start: "2026-11-26T16:00:00+01:00",
        end: "2026-11-26T17:00:00+01:00",
        allDay: false,
        span: "this",
      },
    },
    delete_event: {
      input: { id: "E2", calendar: "Home", occurrence: "2026-11-26", span: "all" },
      sent: { id: "E2", calendar: "Home", occurrence: "2026-11-26T00:00:00", span: "all" },
      result: {
        deleted: true,
        id: "E2",
        title: "Dentist",
        span: "all",
        occurrence: "2026-11-26T15:00:00+01:00",
      },
    },
  },
  contacts: {
    look_up_person: {
      input: { query: "Ada" },
      sent: { query: "Ada", limit: 10 },
      result: {
        people: [
          {
            name: "Ada Example",
            organization: "Example Ltd",
            jobTitle: null,
            phones: [{ label: "Mobile", value: "+44 7700 900123" }],
            emails: [{ label: "Work", value: "ada@example.com" }],
            addresses: ["1 Example Road\nLondon"],
            birthday: null,
          },
        ],
        more: false,
      },
    },
  },
  mail: {
    search_mail: {
      input: { query: "invoice" },
      sent: { query: "invoice", limit: 20 },
      result: {
        messages: [
          {
            id: 4821,
            account: "Work",
            mailbox: "INBOX",
            subject: "Invoice 112",
            from: "Billing <billing@example.com>",
            date: "2026-11-22T11:02:00+01:00",
            read: true,
          },
        ],
        more: true,
        complete: true,
        note: null,
      },
    },
    read_mail: {
      input: { id: 4821, account: "Work", mailbox: "INBOX" },
      sent: { id: 4821, account: "Work", mailbox: "INBOX" },
      result: {
        id: 4821,
        account: "Work",
        mailbox: "INBOX",
        subject: "Invoice 112",
        from: "Billing <billing@example.com>",
        to: ["me@example.com"],
        cc: [],
        date: "2026-11-22T11:02:00+01:00",
        text: "Please find the invoice attached.",
        truncated: false,
        note: null,
      },
    },
    draft_mail: {
      input: { to: ["ada@example.com"], subject: "Lunch", body: "Free on Friday?" },
      sent: { to: ["ada@example.com"], cc: [], subject: "Lunch", body: "Free on Friday?" },
      result: { saved: true, subject: "Lunch", to: ["ada@example.com"], cc: [] },
    },
    send_mail: {
      input: { to: ["ada@example.com"], subject: "Lunch", body: "Free on Friday?" },
      sent: {
        to: ["ada@example.com"],
        cc: [],
        bcc: [],
        subject: "Lunch",
        body: "Free on Friday?",
      },
      result: { sent: true, subject: "Lunch", to: ["ada@example.com"], cc: [], bcc: [] },
    },
  },
  messages: {
    send_message: {
      input: { to: "+44 7700 900123", text: "On my way." },
      sent: { to: "+44 7700 900123", text: "On my way." },
      result: { sent: true, to: "+447700900123" },
    },
  },
};
