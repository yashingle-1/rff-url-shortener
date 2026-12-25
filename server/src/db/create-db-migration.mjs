import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import promptSync from "prompt-sync";
import slugify from "@sindresorhus/slugify";

const require = createRequire(import.meta.url);
const migrationName = process.argv.slice(2).join(" ").trim()
  || promptSync({ sigint: true })("Enter name for migration: ");
const formattedMigrationName = slugify(migrationName);
if (!formattedMigrationName) {
  console.error("Enter a name with at least one letter or number.");
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, [
    require.resolve("knex/bin/cli.js"),
    "migrate:make",
    "--knexfile",
    fileURLToPath(new URL("./knexfile.js", import.meta.url)),
    formattedMigrationName,
  ], { stdio: "inherit" });
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status ?? 1;
}
