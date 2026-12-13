// The checks every task runs before it hands off: typecheck, Biome, and the tests.
// Usage: bun run check

const steps: Array<{ name: string; cmd: string[] }> = [
  { name: "typecheck", cmd: ["bunx", "tsc", "--noEmit", "-p", "tsconfig.json"] },
  { name: "lint", cmd: ["bunx", "biome", "check", "."] },
  { name: "test", cmd: ["bun", "test", "--pass-with-no-tests"] },
];

const failed: string[] = [];

for (const step of steps) {
  const started = performance.now();
  console.log(`\n== ${step.name}: ${step.cmd.join(" ")}`);
  const proc = Bun.spawn(step.cmd, { stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  if (code === 0) {
    console.log(`== ${step.name}: ok (${seconds}s)`);
  } else {
    console.log(`== ${step.name}: FAILED with exit code ${code} (${seconds}s)`);
    failed.push(step.name);
  }
}

if (failed.length > 0) {
  console.log(`\ncheck: FAILED (${failed.join(", ")})`);
  process.exit(1);
}
console.log("\ncheck: ok");
