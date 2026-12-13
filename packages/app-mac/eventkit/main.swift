// KivoBot's Calendar and Reminders helper (M2, T44).
//
// The daemon starts this program once per call. It reads one JSON request on standard input,
// {"op": "...", "input": {...}}, and prints one JSON reply on standard output:
//
//   {"result": {...}}                         the call worked
//   {"problem": "..."}                        a problem the bot can fix, such as a wrong id
//   {"denied": {"entity": "...", "status": "..."}}   macOS has not given access
//   {"failure": {"message": "..."}}           anything else
//
// Dates come in as milliseconds since 1970 and go out as local ISO 8601 with the offset.
// Only `request_access` can show the macOS prompt. Every other call reads the access macOS
// already gave and answers `denied` when it is not full access.
//
// macOS charges a privacy request to the "responsible" program, which would be the app that
// started KivoBot (Terminal, or KivoBot.app), not this helper. So the helper first starts a
// copy of itself that disclaims that link, and the copy does the work. macOS then asks about
// this helper, with the usage text in its embedded Info.plist.

import EventKit
import Foundation

// MARK: - Starting as its own responsible program

/// The copy gets this argument, so it does the work instead of starting another copy. An
/// argument, not an environment variable, so nothing the daemon inherits can switch it.
let childFlag = "--kivobot-eventkit-child"

typealias DisclaimFunction = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32

/// Starts a copy of this program that macOS treats as responsible for itself, waits for it,
/// and returns its exit code. Returns nil when that is not possible, so the caller does the
/// work in this process instead.
func runDisclaimed() -> Int32? {
  if CommandLine.arguments.dropFirst().contains(childFlag) { return nil }
  guard let path = Bundle.main.executablePath else { return nil }
  // RTLD_DEFAULT is (void *)-2 on Darwin.
  guard let handle = UnsafeMutableRawPointer(bitPattern: -2),
    let symbol = dlsym(handle, "responsibility_spawnattrs_setdisclaim")
  else { return nil }
  let disclaim = unsafeBitCast(symbol, to: DisclaimFunction.self)

  var attributes: posix_spawnattr_t? = nil
  guard posix_spawnattr_init(&attributes) == 0 else { return nil }
  defer { posix_spawnattr_destroy(&attributes) }
  guard disclaim(&attributes, 1) == 0 else { return nil }

  let envStrings = ProcessInfo.processInfo.environment.map { "\($0.key)=\($0.value)" }
  let argv: [UnsafeMutablePointer<CChar>?] = [strdup(path), strdup(childFlag), nil]
  let envp: [UnsafeMutablePointer<CChar>?] = envStrings.map { strdup($0) } + [nil]
  defer {
    for pointer in argv { free(pointer) }
    for pointer in envp { free(pointer) }
  }

  // No file actions: the copy shares this program's standard input, output, and error.
  var pid: pid_t = 0
  guard posix_spawn(&pid, path, nil, &attributes, argv, envp) == 0 else { return nil }
  var status: Int32 = 0
  while waitpid(pid, &status, 0) == -1 {
    if errno != EINTR { return 1 }
  }
  // WIFEXITED / WEXITSTATUS, which Swift does not import.
  if status & 0x7f == 0 { return (status >> 8) & 0xff }
  return 1
}

if let code = runDisclaimed() { exit(code) }

// MARK: - Replies

struct Problem: Error { let message: String }
struct Denied: Error {
  let entity: EKEntityType
  let status: String
}

func emit(_ object: [String: Any]) {
  // JSONSerialization raises an Objective-C exception, which Swift cannot catch, on a value
  // it cannot write. Check first.
  guard JSONSerialization.isValidJSONObject(object),
    let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
  else {
    FileHandle.standardOutput.write(Data("{\"failure\":{\"message\":\"The reply could not be written.\"}}\n".utf8))
    return
  }
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
}

func entityName(_ entity: EKEntityType) -> String {
  entity == .reminder ? "reminder" : "event"
}

// MARK: - Values

let isoFormatter: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime]
  formatter.timeZone = TimeZone.current
  return formatter
}()

func iso(_ date: Date?) -> Any {
  guard let date else { return NSNull() }
  return isoFormatter.string(from: date)
}

func orNull(_ text: String?) -> Any {
  guard let text, !text.isEmpty else { return NSNull() }
  return text
}

func capped(_ text: String?, _ limit: Int) -> String? {
  guard let text else { return nil }
  return text.count > limit ? String(text.prefix(limit)) : text
}

/// The longest text the helper takes for each field. The daemon checks the same limits, so
/// these only matter for a request that did not come from it.
let maxLengths: [String: Int] = [
  "id": 500, "calendar": 200, "list": 200, "title": 500, "location": 500, "notes": 10_000,
  "span": 3, "entity": 8,
]

func string(_ input: [String: Any], _ key: String) -> String? {
  guard let value = input[key] as? String else { return nil }
  let limit = maxLengths[key] ?? 500
  return value.count > limit ? String(value.prefix(limit)) : value
}

func requiredString(_ input: [String: Any], _ key: String) throws -> String {
  guard let value = string(input, key), !value.isEmpty else {
    throw Problem(message: "\(key) is missing.")
  }
  return value
}

func date(_ input: [String: Any], _ key: String) -> Date? {
  guard let number = input[key] as? NSNumber else { return nil }
  return Date(timeIntervalSince1970: number.doubleValue / 1000)
}

func requiredDate(_ input: [String: Any], _ key: String) throws -> Date {
  guard let value = date(input, key) else { throw Problem(message: "\(key) is missing.") }
  return value
}

func bool(_ input: [String: Any], _ key: String) -> Bool? {
  (input[key] as? NSNumber)?.boolValue
}

/// A count, kept between 1 and `max`.
func int(_ input: [String: Any], _ key: String, _ fallback: Int, max: Int) -> Int {
  let value = (input[key] as? NSNumber)?.intValue ?? fallback
  return Swift.min(Swift.max(value, 1), max)
}

let calendar = Calendar.current

/// The end of an all-day event as KivoBot reports it: the midnight after its last day.
func allDayEnd(_ end: Date) -> Date {
  let start = calendar.startOfDay(for: end)
  if start == end { return end }
  return calendar.date(byAdding: .day, value: 1, to: start) ?? end
}

/// The end KivoBot is given for an all-day event is the midnight after its last day.
/// EventKit wants the last day itself.
func allDayEndForEventKit(start: Date, end: Date) -> Date {
  let midnight = calendar.startOfDay(for: end)
  guard midnight == end, end > start else { return end }
  return end.addingTimeInterval(-1)
}

// MARK: - Access

/// Waits for an EventKit callback while the run loop keeps turning.
func wait(_ done: () -> Bool) {
  while !done() {
    _ = RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
  }
}

func statusName(_ entity: EKEntityType) -> String {
  // By raw value: `.authorized` and `.fullAccess` share 3.
  switch EKEventStore.authorizationStatus(for: entity).rawValue {
  case 0: return "not_determined"
  case 1: return "restricted"
  case 2: return "denied"
  case 3: return "granted"
  case 4: return "write_only"
  default: return "unknown"
  }
}

func entityIn(_ input: [String: Any]) throws -> EKEntityType {
  switch string(input, "entity") {
  case "event": return .event
  case "reminder": return .reminder
  default: throw Problem(message: "entity must be event or reminder.")
  }
}

/// Shows the macOS prompt when macOS has not asked yet. Returns the status afterwards.
func requestAccess(_ entity: EKEntityType) -> String {
  if statusName(entity) != "not_determined" { return statusName(entity) }
  let store = EKEventStore()
  var finished = false
  let done: (Bool, Error?) -> Void = { _, _ in
    DispatchQueue.main.async { finished = true }
  }
  if #available(macOS 14.0, *) {
    if entity == .event {
      store.requestFullAccessToEvents(completion: done)
    } else {
      store.requestFullAccessToReminders(completion: done)
    }
  } else {
    store.requestAccess(to: entity, completion: done)
  }
  wait { finished }
  return statusName(entity)
}

/// A store for a call that reads or changes data. Throws `Denied` without full access.
func openStore(_ entity: EKEntityType) throws -> EKEventStore {
  let status = statusName(entity)
  guard status == "granted" else { throw Denied(entity: entity, status: status) }
  return EKEventStore()
}

// MARK: - Calendar

func eventCalendars(_ store: EKEventStore, named name: String?) throws -> [EKCalendar] {
  let all = store.calendars(for: .event)
  guard let name else { return all }
  let matches = all.filter { $0.title == name }
  if matches.isEmpty { throw Problem(message: "No calendar has that name.") }
  return matches
}

func eventRecord(_ event: EKEvent, listed: Bool) -> [String: Any] {
  var record: [String: Any] = [
    "id": event.eventIdentifier ?? "",
    "calendar": event.calendar?.title ?? "",
    "title": event.title ?? "",
    "start": iso(event.startDate),
    "end": iso(event.isAllDay ? event.endDate.map(allDayEnd) : event.endDate),
    "allDay": event.isAllDay,
  ]
  if listed {
    record["location"] = orNull(event.location)
    record["repeats"] = event.hasRecurrenceRules
  }
  return record
}

/// "this" (the default) or "all".
func spanIn(_ input: [String: Any]) throws -> String {
  let span = string(input, "span") ?? "this"
  guard span == "this" || span == "all" else { throw Problem(message: "span must be this or all.") }
  return span
}

/// The one occurrence the bot named: the event with that id in that calendar, on the day of
/// `occurrence`, closest to that time. Each repeat of a repeating event shares the id.
func findOccurrence(_ store: EKEventStore, _ input: [String: Any]) throws -> EKEvent {
  let id = try requiredString(input, "id")
  let calendarName = try requiredString(input, "calendar")
  let occurrence = try requiredDate(input, "occurrence")
  let calendars = store.calendars(for: .event).filter { $0.title == calendarName }
  if calendars.isEmpty { throw Problem(message: "No calendar has that name.") }
  let dayStart = calendar.startOfDay(for: occurrence)
  let dayEnd = calendar.date(byAdding: .day, value: 1, to: dayStart) ?? occurrence
  let predicate = store.predicateForEvents(withStart: dayStart, end: dayEnd, calendars: calendars)
  let found = store.events(matching: predicate).filter { $0.eventIdentifier == id }
  let distance = { (event: EKEvent) in abs(event.startDate.timeIntervalSince(occurrence)) }
  guard let event = found.min(by: { distance($0) < distance($1) }) else {
    throw Problem(
      message: "That calendar has no event with that id on that day. List events again.")
  }
  return event
}

/// What a change or delete acts on: the occurrence alone, or the first of the series, which
/// with `futureEvents` reaches every repeat.
func target(_ store: EKEventStore, _ occurrence: EKEvent, span: String) -> (EKEvent, Bool) {
  guard span == "all", occurrence.hasRecurrenceRules, let id = occurrence.eventIdentifier,
    let first = store.event(withIdentifier: id)
  else { return (occurrence, false) }
  return (first, true)
}

/// The event a change or delete would act on, for the approval card. Reads only.
func describeEvent(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.event)
  let occurrence = try findOccurrence(store, input)
  return [
    "title": occurrence.title ?? "",
    "start": iso(occurrence.startDate),
    "allDay": occurrence.isAllDay,
    "repeats": occurrence.hasRecurrenceRules,
  ]
}

func listCalendars() throws -> [String: Any] {
  let store = try openStore(.event)
  let calendars = store.calendars(for: .event).map { calendar -> [String: Any] in
    ["name": calendar.title, "writable": calendar.allowsContentModifications]
  }
  return ["calendars": calendars]
}

func listEvents(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.event)
  let start = try requiredDate(input, "start")
  let end = try requiredDate(input, "end")
  let limit = int(input, "limit", 100, max: 500)
  let calendars = try eventCalendars(store, named: string(input, "calendar"))
  if calendars.isEmpty { return ["events": [], "more": false] }
  let predicate = store.predicateForEvents(withStart: start, end: end, calendars: calendars)
  let events = store.events(matching: predicate)
    .filter { $0.startDate < end && $0.endDate > start }
    .sorted { $0.startDate < $1.startDate }
  let shown = events.prefix(limit).map { eventRecord($0, listed: true) }
  return ["events": Array(shown), "more": events.count > shown.count]
}

func addEvent(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.event)
  let start = try requiredDate(input, "start")
  let end = try requiredDate(input, "end")
  let target: EKCalendar
  if let name = string(input, "calendar") {
    guard let found = try eventCalendars(store, named: name).first(where: { $0.allowsContentModifications })
    else { throw Problem(message: "That calendar cannot be changed.") }
    target = found
  } else {
    guard let found = store.defaultCalendarForNewEvents ?? store.calendars(for: .event)
      .first(where: { $0.allowsContentModifications })
    else { throw Problem(message: "Calendar has no calendar that can be changed.") }
    target = found
  }
  let event = EKEvent(eventStore: store)
  event.calendar = target
  event.title = try requiredString(input, "title")
  let allDay = bool(input, "allDay") ?? false
  event.isAllDay = allDay
  event.startDate = start
  event.endDate = allDay ? allDayEndForEventKit(start: start, end: end) : end
  if let location = string(input, "location"), !location.isEmpty { event.location = location }
  if let notes = string(input, "notes"), !notes.isEmpty { event.notes = notes }
  try store.save(event, span: .thisEvent, commit: true)
  return eventRecord(event, listed: false)
}

func changeEvent(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.event)
  let occurrence = try findOccurrence(store, input)
  let (event, wholeSeries) = target(store, occurrence, span: try spanIn(input))
  // A new start and end are for the occurrence the bot named. A new start alone keeps the
  // length. For the whole series, the first event moves by the same amount.
  let oldStart = occurrence.startDate!
  let oldEnd = occurrence.isAllDay ? allDayEnd(occurrence.endDate) : occurrence.endDate!
  let newStart = date(input, "start") ?? oldStart
  let newEnd = date(input, "end") ?? newStart.addingTimeInterval(oldEnd.timeIntervalSince(oldStart))
  if newEnd <= newStart { throw Problem(message: "The event must end after it starts.") }
  let baseStart = event.startDate!
  let baseEnd = event.isAllDay ? allDayEnd(event.endDate) : event.endDate!
  let start = baseStart.addingTimeInterval(newStart.timeIntervalSince(oldStart))
  var end = baseEnd.addingTimeInterval(newEnd.timeIntervalSince(oldEnd))
  let allDay = bool(input, "allDay") ?? event.isAllDay
  if allDay { end = allDayEndForEventKit(start: start, end: end) }
  event.isAllDay = allDay
  event.startDate = start
  event.endDate = end
  if let title = string(input, "title") { event.title = title }
  if let location = string(input, "location") { event.location = location.isEmpty ? nil : location }
  if let notes = string(input, "notes") { event.notes = notes.isEmpty ? nil : notes }
  try store.save(event, span: wholeSeries ? .futureEvents : .thisEvent, commit: true)
  var record = eventRecord(event, listed: false)
  record["span"] = wholeSeries ? "all" : "this"
  return record
}

func deleteEvent(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.event)
  let occurrence = try findOccurrence(store, input)
  let (event, wholeSeries) = target(store, occurrence, span: try spanIn(input))
  let record: [String: Any] = [
    "deleted": true,
    "id": occurrence.eventIdentifier ?? "",
    "title": occurrence.title ?? "",
    "span": wholeSeries ? "all" : "this",
    "occurrence": iso(occurrence.startDate),
  ]
  try store.remove(event, span: wholeSeries ? .futureEvents : .thisEvent, commit: true)
  return record
}

// MARK: - Reminders

func reminderLists(_ store: EKEventStore, named name: String?) throws -> [EKCalendar] {
  let all = store.calendars(for: .reminder)
  guard let name else { return all }
  let matches = all.filter { $0.title == name }
  if matches.isEmpty { throw Problem(message: "No list in Reminders has that name.") }
  return matches
}

func fetchReminders(_ store: EKEventStore, _ predicate: NSPredicate) -> [EKReminder] {
  var found: [EKReminder]? = nil
  var finished = false
  store.fetchReminders(matching: predicate) { reminders in
    let list = reminders ?? []
    DispatchQueue.main.async {
      found = list
      finished = true
    }
  }
  wait { finished }
  return found ?? []
}

func dueDate(_ reminder: EKReminder) -> (Date?, Bool) {
  guard let components = reminder.dueDateComponents else { return (nil, false) }
  let allDay = components.hour == nil
  var local = components
  if local.calendar == nil { local.calendar = calendar }
  return (local.date ?? calendar.date(from: components), allDay)
}

func findReminder(_ store: EKEventStore, _ input: [String: Any]) throws -> EKReminder {
  let id = try requiredString(input, "id")
  guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
    throw Problem(message: "No reminder has that id. List reminders again to get a current id.")
  }
  return reminder
}

func listReminderLists() throws -> [String: Any] {
  let store = try openStore(.reminder)
  let lists = store.calendars(for: .reminder).map { list -> [String: Any] in
    ["name": list.title, "writable": list.allowsContentModifications]
  }
  return ["lists": lists]
}

func listReminders(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.reminder)
  let lists = try reminderLists(store, named: string(input, "list"))
  let limit = int(input, "limit", 50, max: 200)
  let includeCompleted = bool(input, "includeCompleted") ?? false
  if lists.isEmpty { return ["reminders": [], "more": false] }
  let predicate =
    includeCompleted
    ? store.predicateForReminders(in: lists)
    : store.predicateForIncompleteReminders(
      withDueDateStarting: nil, ending: nil, calendars: lists)
  let order = Dictionary(uniqueKeysWithValues: lists.enumerated().map { ($1.calendarIdentifier, $0) })
  let reminders = fetchReminders(store, predicate).sorted { a, b in
    let listA = order[a.calendar?.calendarIdentifier ?? ""] ?? Int.max
    let listB = order[b.calendar?.calendarIdentifier ?? ""] ?? Int.max
    if listA != listB { return listA < listB }
    let dueA = dueDate(a).0 ?? Date.distantFuture
    let dueB = dueDate(b).0 ?? Date.distantFuture
    if dueA != dueB { return dueA < dueB }
    return (a.creationDate ?? Date.distantPast) < (b.creationDate ?? Date.distantPast)
  }
  let shown = reminders.prefix(limit).map { reminder -> [String: Any] in
    let (due, allDay) = dueDate(reminder)
    return [
      "id": reminder.calendarItemIdentifier,
      "title": reminder.title ?? "",
      "list": reminder.calendar?.title ?? "",
      "due": iso(due),
      "allDay": allDay,
      "completed": reminder.isCompleted,
      "notes": orNull(capped(reminder.notes, 2000)),
    ]
  }
  return ["reminders": Array(shown), "more": reminders.count > shown.count]
}

func addReminder(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.reminder)
  let list: EKCalendar
  if let name = string(input, "list") {
    guard let found = try reminderLists(store, named: name).first else {
      throw Problem(message: "No list in Reminders has that name.")
    }
    list = found
  } else {
    guard let found = store.defaultCalendarForNewReminders() else {
      throw Problem(message: "Reminders has no default list.")
    }
    list = found
  }
  let reminder = EKReminder(eventStore: store)
  reminder.calendar = list
  reminder.title = try requiredString(input, "title")
  if let notes = string(input, "notes"), !notes.isEmpty { reminder.notes = notes }
  if let due = date(input, "due") {
    if bool(input, "allDay") ?? false {
      reminder.dueDateComponents = calendar.dateComponents([.calendar, .year, .month, .day], from: due)
    } else {
      reminder.dueDateComponents = calendar.dateComponents(
        [.calendar, .timeZone, .year, .month, .day, .hour, .minute, .second], from: due)
      // A due time alone does not alert. Reminders made in the app with a time do.
      reminder.addAlarm(EKAlarm(absoluteDate: due))
    }
  }
  try store.save(reminder, commit: true)
  return [
    "id": reminder.calendarItemIdentifier,
    "title": reminder.title ?? "",
    "list": list.title,
    "due": iso(dueDate(reminder).0),
  ]
}

func completeReminder(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.reminder)
  let reminder = try findReminder(store, input)
  reminder.isCompleted = true
  try store.save(reminder, commit: true)
  return ["id": reminder.calendarItemIdentifier, "title": reminder.title ?? "", "completed": true]
}

func deleteReminder(_ input: [String: Any]) throws -> [String: Any] {
  let store = try openStore(.reminder)
  let reminder = try findReminder(store, input)
  let id = reminder.calendarItemIdentifier
  let title = reminder.title ?? ""
  try store.remove(reminder, commit: true)
  return ["deleted": true, "id": id, "title": title]
}

// MARK: - The call

func handle(_ op: String, _ input: [String: Any]) throws -> [String: Any] {
  switch op {
  case "status":
    let entity = try entityIn(input)
    return ["entity": entityName(entity), "status": statusName(entity)]
  case "request_access":
    let entity = try entityIn(input)
    return ["entity": entityName(entity), "status": requestAccess(entity)]
  case "list_calendars": return try listCalendars()
  case "list_events": return try listEvents(input)
  case "add_event": return try addEvent(input)
  case "change_event": return try changeEvent(input)
  case "delete_event": return try deleteEvent(input)
  case "describe_event": return try describeEvent(input)
  case "list_reminder_lists": return try listReminderLists()
  case "list_reminders": return try listReminders(input)
  case "add_reminder": return try addReminder(input)
  case "complete_reminder": return try completeReminder(input)
  case "delete_reminder": return try deleteReminder(input)
  default: throw Problem(message: "The helper has no call named \(op).")
  }
}

let request = FileHandle.standardInput.readDataToEndOfFile()
guard
  let parsed = try? JSONSerialization.jsonObject(with: request) as? [String: Any],
  let op = parsed["op"] as? String
else {
  emit(["failure": ["message": "The request was not valid JSON."]])
  exit(0)
}
let input = parsed["input"] as? [String: Any] ?? [:]

do {
  emit(["result": try handle(op, input)])
} catch let error as Problem {
  emit(["problem": error.message])
} catch let error as Denied {
  emit(["denied": ["entity": entityName(error.entity), "status": error.status]])
} catch {
  emit(["failure": ["message": error.localizedDescription]])
}
exit(0)
