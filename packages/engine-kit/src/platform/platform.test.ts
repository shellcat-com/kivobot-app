import { describe, expect, test } from "bun:test";
import {
  defaultDataDir,
  executableNames,
  expandHome,
  fallbackDirs,
  featuresOf,
  hasDirectory,
  hostSystem,
  keepAwakeArgv,
  memoryPressureLevel,
  openUrlCommand,
  PRESSURE,
  parseLinuxPressure,
  parseWindowsProcesses,
  pathDelimiter,
  psAllArgs,
  revealCommand,
  type SignalIo,
  signalTree,
  TASKKILL_NOT_FOUND,
  taskkillArgv,
  treeSpawnOptions,
  type WindowsProcess,
  windowsKillTree,
  windowsProcessArgv,
  windowsProcesses,
  windowsProgram,
  windowsRoot,
  windowsTreeOf,
} from "./index";

// Every system's branch runs here, on macOS, with the system passed in. Nothing here starts
// a Windows or Linux program: the commands are fakes that record what they were given.

describe("which system", () => {
  test("maps Node's platform names", () => {
    expect(hostSystem("darwin")).toBe("mac");
    expect(hostSystem("win32")).toBe("windows");
    expect(hostSystem("linux")).toBe("linux");
    expect(hostSystem("freebsd")).toBe("linux");
    expect(hostSystem()).toBe(process.platform === "darwin" ? "mac" : hostSystem(process.platform));
  });

  test("the Mac-only features are hidden elsewhere", () => {
    for (const system of ["windows", "linux"] as const) {
      const f = featuresOf(system);
      expect([f.macApps, f.eventKit, f.snapshots, f.privacySettings, f.iconRedraw]).toEqual([
        false,
        false,
        false,
        false,
        false,
      ]);
    }
    const mac = featuresOf("mac");
    expect([mac.macApps, mac.eventKit, mac.snapshots, mac.iconRedraw]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(featuresOf("windows").secrets).toBe("credential-manager");
    expect(featuresOf("linux").secrets).toBe("secret-service");
    expect(featuresOf("mac").secrets).toBe("keychain");
    expect(featuresOf("windows").loginShellPath).toBe(false);
    expect(featuresOf("windows").phoneNotice).toBe(false);
    expect(featuresOf("linux").phoneNotice).toBe(true);
  });
});

describe("the data folder", () => {
  test("macOS keeps Application Support", () => {
    expect(defaultDataDir("mac", {}, "/Users/me")).toBe(
      "/Users/me/Library/Application Support/KivoBot",
    );
  });

  test("Windows uses APPDATA, else the roaming folder under the home folder", () => {
    expect(
      defaultDataDir("windows", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, "C:\\Users\\me"),
    ).toBe("C:\\Users\\me\\AppData\\Roaming\\KivoBot");
    expect(defaultDataDir("windows", {}, "C:\\Users\\me")).toBe(
      "C:\\Users\\me\\AppData\\Roaming\\KivoBot",
    );
    // A relative APPDATA is not trusted.
    expect(defaultDataDir("windows", { APPDATA: "here" }, "C:\\Users\\me")).toBe(
      "C:\\Users\\me\\AppData\\Roaming\\KivoBot",
    );
  });

  test("Linux follows XDG_DATA_HOME when it is absolute", () => {
    expect(defaultDataDir("linux", {}, "/home/me")).toBe("/home/me/.local/share/kivobot");
    expect(defaultDataDir("linux", { XDG_DATA_HOME: "/data/me" }, "/home/me")).toBe(
      "/data/me/kivobot",
    );
    expect(defaultDataDir("linux", { XDG_DATA_HOME: "rel" }, "/home/me")).toBe(
      "/home/me/.local/share/kivobot",
    );
  });
});

describe("opening links and folders", () => {
  const url = "https://example.com/?a=1&b=^2";

  test("each system's opener gets the address as one argument", () => {
    expect(openUrlCommand(url, "mac")).toEqual(["/usr/bin/open", url]);
    expect(openUrlCommand(url, "windows", {})).toEqual([
      "C:\\Windows\\System32\\rundll32.exe",
      "url.dll,FileProtocolHandler",
      url,
    ]);
    expect(openUrlCommand(url, "linux")).toEqual(["xdg-open", url]);
  });

  test("Windows programs are named by their full path under %SystemRoot%", () => {
    const env = { SystemRoot: "D:\\WinNT" };
    expect(windowsRoot(env)).toBe("D:\\WinNT");
    expect(windowsRoot({ SYSTEMROOT: "E:\\Win" })).toBe("E:\\Win");
    // Not set, empty, or not a full path with a drive: C:\Windows.
    expect(windowsRoot({})).toBe("C:\\Windows");
    expect(windowsRoot({ SystemRoot: "" })).toBe("C:\\Windows");
    expect(windowsRoot({ SystemRoot: "Windows" })).toBe("C:\\Windows");
    expect(windowsRoot({ SystemRoot: "\\Windows" })).toBe("C:\\Windows");

    expect(windowsProgram("taskkill.exe", env)).toBe("D:\\WinNT\\System32\\taskkill.exe");
    expect(windowsProgram("tasklist.exe", env)).toBe("D:\\WinNT\\System32\\tasklist.exe");
    expect(windowsProgram("rundll32.exe", env)).toBe("D:\\WinNT\\System32\\rundll32.exe");
    expect(windowsProgram("powershell.exe", env)).toBe(
      "D:\\WinNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    // Explorer sits in the Windows folder itself.
    expect(windowsProgram("explorer.exe", env)).toBe("D:\\WinNT\\explorer.exe");

    expect(openUrlCommand(url, "windows", env)[0]).toBe("D:\\WinNT\\System32\\rundll32.exe");
    expect(taskkillArgv(7, env)[0]).toBe("D:\\WinNT\\System32\\taskkill.exe");
    expect(windowsProcessArgv(env)[0]).toBe(
      "D:\\WinNT\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    expect(revealCommand("C:\\a.txt", "windows", env).argv[0]).toBe("D:\\WinNT\\explorer.exe");
  });

  test("Reveal selects the file on macOS and Windows, opens its folder on Linux", () => {
    expect(revealCommand("/a/b/c.txt", "mac")).toEqual({
      argv: ["/usr/bin/open", "-R", "/a/b/c.txt"],
      exitCodeMeaningful: true,
    });
    expect(revealCommand("C:\\a\\c.txt", "windows", {})).toEqual({
      argv: ["C:\\Windows\\explorer.exe", "/select,", "C:\\a\\c.txt"],
      exitCodeMeaningful: false,
    });
    expect(revealCommand("/home/me/c.txt", "linux")).toEqual({
      argv: ["xdg-open", "/home/me"],
      exitCodeMeaningful: true,
    });
  });

  test("Windows Reveal keeps a path with spaces as its own argument after /select,", () => {
    const file = "C:\\Users\\Ada Lovelace\\My Files\\notes (final).txt";
    const { argv } = revealCommand(file, "windows", {});
    // Two arguments: the spawn quotes the path alone, so Explorer reads
    // `/select, "C:\Users\Ada Lovelace\..."`. One argument would be quoted as a whole.
    expect(argv).toEqual(["C:\\Windows\\explorer.exe", "/select,", file]);
    expect(argv.some((arg) => arg.startsWith("/select,") && arg.length > 8)).toBe(false);
  });
});

describe("the PATH lookup", () => {
  test("fallback folders per system, with the home folder in the system's form", () => {
    expect(fallbackDirs("mac")).toEqual([
      "~/.local/bin",
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "~/.bun/bin",
    ]);
    expect(fallbackDirs("linux")).not.toContain("/opt/homebrew/bin");
    expect(fallbackDirs("windows")).toContain("~/AppData/Roaming/npm");
    expect(expandHome("~/.bun/bin", "/home/me", "linux")).toBe("/home/me/.bun/bin");
    expect(expandHome("~/AppData/Roaming/npm", "C:\\Users\\me", "windows")).toBe(
      "C:\\Users\\me\\AppData\\Roaming\\npm",
    );
    expect(expandHome("/usr/local/bin", "/home/me", "linux")).toBe("/usr/local/bin");
    expect(pathDelimiter("windows")).toBe(";");
    expect(pathDelimiter("linux")).toBe(":");
  });

  test("Windows tries each PATHEXT ending; other systems the bare name", () => {
    expect(executableNames("claude", "mac")).toEqual(["claude"]);
    expect(executableNames("claude", "linux")).toEqual(["claude"]);
    expect(executableNames("claude", "windows", {})).toEqual([
      "claude.com",
      "claude.exe",
      "claude.bat",
      "claude.cmd",
    ]);
    expect(executableNames("claude", "windows", { PATHEXT: ".EXE;.CMD" })).toEqual([
      "claude.exe",
      "claude.cmd",
    ]);
    expect(executableNames("claude.CMD", "windows", { PATHEXT: ".EXE;.CMD" })).toEqual([
      "claude.CMD",
    ]);
    expect(hasDirectory("bin\\claude", "windows")).toBe(true);
    expect(hasDirectory("bin\\claude", "linux")).toBe(false);
    expect(hasDirectory("bin/claude", "linux")).toBe(true);
  });
});

describe("process trees", () => {
  const proc = (pid: number, ppid: number, start: string | null): WindowsProcess => ({
    pid,
    ppid,
    rssKb: 1,
    start,
    args: null,
  });
  /** 42 with a child and a grandchild, and 30: older than 42, with 42's pid as its parent. */
  const TREE = [
    proc(42, 4, "2026-11-24T10:00:00.0000000Z"),
    proc(43, 42, "2026-11-24T10:00:01.0000000Z"),
    proc(44, 43, "2026-11-24T10:00:02.0000000Z"),
    proc(30, 42, "2026-11-24T09:00:00.0000000Z"),
    proc(31, 30, "2026-11-24T10:00:03.0000000Z"),
  ];

  function fakeIo(
    code: number | null | ((pid: number) => number | null) = 0,
    rows: WindowsProcess[] = TREE,
  ) {
    const kills: Array<[number, NodeJS.Signals | 0]> = [];
    const runs: string[][] = [];
    const io: SignalIo = {
      kill: (pid, signal) => void kills.push([pid, signal]),
      run: (argv) => {
        runs.push(argv);
        return typeof code === "function" ? code(Number(argv[2])) : code;
      },
      processes: () => rows,
    };
    return { io, kills, runs };
  }

  test("POSIX starts a new group; Windows stays attached with no console window", () => {
    expect(treeSpawnOptions("mac")).toEqual({ detached: true });
    expect(treeSpawnOptions("linux")).toEqual({ detached: true });
    expect(treeSpawnOptions("windows")).toEqual({ detached: false, windowsHide: true });
  });

  test("macOS and Linux signal the group with a negative pid", () => {
    for (const system of ["mac", "linux"] as const) {
      const { io, kills, runs } = fakeIo();
      signalTree(42, "SIGTERM", system, io);
      signalTree(42, 0, system, io);
      expect(kills).toEqual([
        [-42, "SIGTERM"],
        [-42, 0],
      ]);
      expect(runs).toEqual([]);
    }
  });

  test("Windows checks the head with signal 0 and ends each checked process by itself", () => {
    const { io, kills, runs } = fakeIo(0);
    signalTree(42, 0, "windows", io);
    expect(runs).toEqual([]);
    signalTree(42, "SIGTERM", "windows", io);
    expect(kills).toEqual([[42, 0]]);
    // The head first, then its child and grandchild. Never /T, and never 30 or 31.
    expect(runs).toEqual([taskkillArgv(42), taskkillArgv(43), taskkillArgv(44)]);
    expect(taskkillArgv(42, {})).toEqual([
      "C:\\Windows\\System32\\taskkill.exe",
      "/PID",
      "42",
      "/F",
    ]);
    signalTree(42, "SIGKILL", "windows", io);
    expect(runs).toHaveLength(6);
  });

  test("a Windows child that started before its parent is not in the tree (pid reuse)", () => {
    expect(windowsTreeOf(42, TREE).map((p) => p.pid)).toEqual([42, 43, 44]);
    // 30 is older than 42, so 42 was given a dead parent's pid. 31 below it is not followed.
    expect(windowsTreeOf(30, TREE).map((p) => p.pid)).toEqual([30, 31]);
    // The same instant is not earlier.
    const same = [proc(1000, 4, "2026-11-24T10:00:00Z"), proc(1001, 1000, "2026-11-24T10:00:00Z")];
    expect(windowsTreeOf(1000, same).map((p) => p.pid)).toEqual([1000, 1001]);
    // A start time Windows did not give cannot be checked: the child is dropped, and under a
    // head with no start time every child is.
    const unknown = [proc(1000, 4, "2026-11-24T10:00:00Z"), proc(1001, 1000, null)];
    expect(windowsTreeOf(1000, unknown).map((p) => p.pid)).toEqual([1000]);
    const blind = [proc(1000, 4, null), proc(1001, 1000, "2026-11-24T10:00:00Z")];
    expect(windowsTreeOf(1000, blind).map((p) => p.pid)).toEqual([1000]);
    // A head that has exited: nothing below it can be checked.
    expect(windowsTreeOf(42, TREE.slice(1))).toEqual([]);
    // A loop in the links ends.
    const loop = [proc(5, 6, "2026-11-24T10:00:00Z"), proc(6, 5, "2026-11-24T10:00:00Z")];
    expect(windowsTreeOf(5, loop).map((p) => p.pid)).toEqual([5, 6]);
  });

  test("windowsKillTree gives the pids and taskkill's code for each", () => {
    const { io, runs } = fakeIo((pid) => (pid === 44 ? TASKKILL_NOT_FOUND : 0));
    expect(windowsKillTree(42, true, io)).toEqual({
      pids: [42, 43, 44],
      codes: [0, 0, TASKKILL_NOT_FOUND],
    });
    expect(windowsKillTree(42, false, io).pids).toEqual([43, 44]);
    expect(runs.map((argv) => argv[2])).toEqual(["42", "43", "44", "43", "44"]);
    // One child already gone is not an error.
    expect(() => signalTree(42, "SIGKILL", "windows", io)).not.toThrow();
  });

  test("Windows reports a missing tree as ESRCH and other failures as EPERM", () => {
    const gone = fakeIo(TASKKILL_NOT_FOUND);
    expect(() => signalTree(42, "SIGTERM", "windows", gone.io)).toThrow(
      expect.objectContaining({ code: "ESRCH" }),
    );
    // The head is not in the list: taskkill is never run.
    const absent = fakeIo(0, []);
    expect(() => signalTree(42, "SIGTERM", "windows", absent.io)).toThrow(
      expect.objectContaining({ code: "ESRCH" }),
    );
    expect(absent.runs).toEqual([]);
    const refused = fakeIo(1);
    expect(() => signalTree(42, "SIGKILL", "windows", refused.io)).toThrow(
      expect.objectContaining({ code: "EPERM" }),
    );
    const missing = fakeIo(null);
    expect(() => signalTree(42, "SIGKILL", "windows", missing.io)).toThrow(
      expect.objectContaining({ code: "EPERM" }),
    );
  });

  test("ps lists every process: macOS as before, Linux with -e", () => {
    expect(psAllArgs("pid=,rss=", "mac")).toEqual(["-axo", "pid=,rss="]);
    expect(psAllArgs("pid=,rss=", "linux")).toEqual(["-e", "-o", "pid=,rss="]);
  });
});

describe("the Windows process list", () => {
  const rows = [
    { pid: 10, ppid: 1, rss: 2048, start: "2026-11-24T01:02:03.0000000Z", args: "kivobotd.exe" },
    { pid: 11, ppid: 10, rss: 100, start: null, args: null },
    { pid: 12, ppid: 11, rss: 50, start: "2026-11-24T01:02:04Z", args: "node x" },
    { pid: 20, ppid: 1, rss: 1, start: "", args: "other" },
  ];

  test("reads PowerShell's JSON, one process or many", () => {
    const all = parseWindowsProcesses(JSON.stringify(rows));
    expect(all.map((p) => p.pid)).toEqual([10, 11, 12, 20]);
    expect(all[0]).toEqual({
      pid: 10,
      ppid: 1,
      rssKb: 2048,
      start: "2026-11-24T01:02:03.0000000Z",
      args: "kivobotd.exe",
    });
    expect(all[1]?.args).toBeNull();
    expect(all[3]?.start).toBeNull();
    expect(parseWindowsProcesses(JSON.stringify(rows[0])).map((p) => p.pid)).toEqual([10]);
    expect(parseWindowsProcesses("not json")).toEqual([]);
    expect(parseWindowsProcesses('[{"pid":"x","ppid":1}]')).toEqual([]);
  });

  test("runs Windows PowerShell with no profile", () => {
    const seen: string[][] = [];
    const list = windowsProcesses((argv) => {
      seen.push(argv);
      return JSON.stringify(rows);
    });
    expect(list).toHaveLength(4);
    expect(seen[0]?.slice(0, 4)).toEqual(windowsProcessArgv().slice(0, 4));
    expect(seen[0]?.[0]).toBe(windowsProgram("powershell.exe"));
    expect(seen[0]).toContain("-NoProfile");
    expect(windowsProcesses(() => null)).toEqual([]);
  });
});

describe("memory pressure", () => {
  const io = (run: string | null, file: string | null) => ({
    run: () => run,
    readFile: () => file,
  });

  test("macOS reads sysctl", () => {
    expect(memoryPressureLevel("mac", io("4\n", null))).toBe(4);
    expect(memoryPressureLevel("mac", io("1\n", null))).toBe(1);
    expect(memoryPressureLevel("mac", io(null, null))).toBeNull();
    expect(memoryPressureLevel("mac", io("x", null))).toBeNull();
    expect(memoryPressureLevel("mac", io("1.5", null))).toBeNull();
  });

  test("macOS gives 0 for a 0 or empty reading, as before T55, not null", () => {
    expect(memoryPressureLevel("mac", io("0\n", null))).toBe(0);
    expect(memoryPressureLevel("mac", io("", null))).toBe(0);
    expect(memoryPressureLevel("mac", io("\n", null))).toBe(0);
  });

  test("Linux maps pressure stall information to macOS levels", () => {
    const calm =
      "some avg10=0.00 avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
    const busy =
      "some avg10=25.10 avg60=3.00 avg300=1.00 total=9\nfull avg10=2.00 avg60=0.00 avg300=0.00 total=1\n";
    const stuck =
      "some avg10=60.00 avg60=3.00 avg300=1.00 total=9\nfull avg10=15.50 avg60=0.00 avg300=0.00 total=1\n";
    expect(parseLinuxPressure(calm)).toBe(PRESSURE.normal);
    expect(parseLinuxPressure(busy)).toBe(PRESSURE.warning);
    expect(parseLinuxPressure(stuck)).toBe(PRESSURE.critical);
    expect(parseLinuxPressure("nothing here")).toBeNull();
    expect(memoryPressureLevel("linux", io(null, stuck))).toBe(PRESSURE.critical);
    expect(memoryPressureLevel("linux", io(null, null))).toBeNull();
  });

  test("Windows has no reading", () => {
    expect(memoryPressureLevel("windows", io("4", "full avg10=99"))).toBeNull();
  });
});

describe("keeping the computer awake", () => {
  test("caffeinate on macOS, systemd-inhibit around tail on Linux, nothing on Windows", () => {
    expect(keepAwakeArgv(7, "mac")).toEqual(["caffeinate", "-i", "-w", "7"]);
    const linux = keepAwakeArgv(7, "linux") ?? [];
    expect(linux[0]).toBe("systemd-inhibit");
    expect(linux.slice(-4)).toEqual(["tail", "--pid=7", "-f", "/dev/null"]);
    expect(keepAwakeArgv(7, "windows")).toBeNull();
  });
});
