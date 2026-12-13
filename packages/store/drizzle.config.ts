// drizzle-kit settings for this package. `bun run db:generate` writes a new migration
// into src/generated/migrations after a change to src/schema.ts.
export default {
  dialect: "sqlite",
  schema: "./src/schema.ts",
  out: "./src/generated/migrations",
};
