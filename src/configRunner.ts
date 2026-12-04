import { execFile, ExecFileException } from "node:child_process";
import { currentSearchEnvironment, resolveOnPath } from "./commandPath";
import { parseCheck } from "./configCheck";
import { CheckResult } from "./configMessages";
import { ConfigSchema, parseSchemaOf } from "./configSchema";
import { ConfigFormat, ConfigValues, parsePrintedConfig } from "./configValues";
import { parseVersion } from "./version";

export interface Output {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error: ExecFileException | null;
}

function run(command: string, args: string[], cwd: string, timeout: number): Promise<Output> {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, timeout, shell: false, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      const exitCode = error === null ? 0 : typeof error.code === "number" ? error.code : null;
      resolve({ exitCode, stdout, stderr, error });
    });
  });
}

export interface LoadedSchema {
  schema: ConfigSchema;
  version: string | undefined;
}

const cache = new Map<string, Promise<ConfigSchema>>();

export type RunCommand = (args: string[]) => Promise<Output>;

export async function loadSchema(executable: string, cwd: string, format: ConfigFormat = 1): Promise<LoadedSchema> {
  const command = resolveOnPath(executable, currentSearchEnvironment());
  const versionOutput = await run(command, ["version"], cwd, 10000);
  const version = versionOutput.exitCode === 0 ? parseVersion(versionOutput.stdout) : undefined;
  const key = `${command}\u0000${version ?? "unknown"}\u0000${String(format)}`;
  let schema = cache.get(key);
  if (schema === undefined || version === undefined) {
    schema = fetchSchema((args) => run(command, args, cwd, 15000), format, version);
    cache.set(key, schema);
    schema.catch(() => cache.delete(key));
  }
  return { schema: await schema, version };
}

function firstLine(output: Output): string {
  return output.stderr.trim().split("\n").at(0) ?? output.error?.message ?? "";
}

export async function fetchSchema(runCommand: RunCommand, format: ConfigFormat, version: string | undefined): Promise<ConfigSchema> {
  const named = `outskirts${version === undefined ? "" : ` ${version}`}`;
  const versioned = await runCommand(["config", "schema", "--version", String(format)]);
  if (versioned.exitCode === 0) {
    return parseSchemaOf(versioned.stdout, format);
  }
  if (format === 2) {
    const detail = firstLine(versioned);
    throw new Error(
      `${named} did not print the schema of the format 2 (outskirts config schema --version 2)` +
        `${detail === "" ? "" : `: ${detail}`}. Update outskirts to see a configuration file of the format 2 here.`,
    );
  }
  const output = await runCommand(["config", "schema"]);
  if (output.exitCode !== 0) {
    const detail = firstLine(output);
    throw new Error(
      `${named} did not print its configuration schema (outskirts config schema)` +
        `${detail === "" ? "" : `: ${detail}`}. Update outskirts to edit the configuration here.`,
    );
  }
  return parseSchemaOf(output.stdout, 1);
}

export async function checkConfig(executable: string, root: string, file: string): Promise<CheckResult> {
  let command: string;
  try {
    command = resolveOnPath(executable, currentSearchEnvironment());
  } catch (error) {
    return { state: "unavailable", messages: [error instanceof Error ? error.message : String(error)] };
  }
  const output = await run(command, ["config", "check", "--project-root", root, "--config", file], root, 30000);
  if (output.exitCode === null && output.error !== null) {
    return { state: "unavailable", messages: [output.error.killed === true ? "outskirts config check did not answer in time." : output.error.message] };
  }
  return parseCheck(output.exitCode, `${output.stdout}\n${output.stderr}`, file);
}

const usageErrorStatus = 64;
const withoutConfigPrint = new Set<string>();

export type PrintedConfig = { state: "printed"; values: ConfigValues } | { state: "unsupported" } | { state: "failed"; message: string };

export async function printConfig(executable: string, cwd: string, version: string | undefined, configured: string | undefined): Promise<PrintedConfig> {
  let command: string;
  try {
    command = resolveOnPath(executable, currentSearchEnvironment());
  } catch (error) {
    return { state: "failed", message: error instanceof Error ? error.message : String(error) };
  }
  const key = version === undefined ? undefined : `${command}\u0000${version}`;
  if (key !== undefined && withoutConfigPrint.has(key)) {
    return { state: "unsupported" };
  }
  const output = await run(command, ["config", "print", "--format", "json", ...(configured === undefined ? [] : ["--config", configured])], cwd, 15000);
  if (output.exitCode === usageErrorStatus) {
    if (key !== undefined) {
      withoutConfigPrint.add(key);
    }
    return { state: "unsupported" };
  }
  if (output.exitCode !== 0) {
    const detail = output.stderr.trim().split("\n").at(0) ?? "";
    return { state: "failed", message: detail !== "" ? detail : output.error?.message ?? `exit status ${String(output.exitCode)}` };
  }
  try {
    return { state: "printed", values: parsePrintedConfig(output.stdout) };
  } catch (error) {
    return { state: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}

const migrateSupport = new Map<string, Promise<boolean>>();

export async function knowsConfigMigrate(runCommand: RunCommand): Promise<boolean> {
  const output = await runCommand(["config", "migrate", "--help"]);
  return output.exitCode === 0 && output.stdout.includes("--apply");
}

export async function supportsConfigMigrate(executable: string, cwd: string): Promise<boolean> {
  const command = resolveOnPath(executable, currentSearchEnvironment());
  const versionOutput = await run(command, ["version"], cwd, 10000);
  const version = versionOutput.exitCode === 0 ? parseVersion(versionOutput.stdout) : undefined;
  const key = `${command}\u0000${version ?? "unknown"}`;
  let known = migrateSupport.get(key);
  if (known === undefined || version === undefined) {
    known = knowsConfigMigrate((args) => run(command, args, cwd, 15000));
    migrateSupport.set(key, known);
  }
  return known;
}

export type MigrateResult = { state: "migrated" } | { state: "failed"; message: string };

export async function runConfigMigrate(runCommand: RunCommand, root: string, file: string): Promise<MigrateResult> {
  const output = await runCommand(["config", "migrate", "--apply", "--project-root", root, "--config", file]);
  if (output.exitCode === 0) {
    return { state: "migrated" };
  }
  const detail = output.stderr.trim();
  const reason = detail !== "" ? detail : output.error?.message ?? `exit status ${String(output.exitCode)}`;
  return { state: "failed", message: `outskirts config migrate did not migrate ${file}: ${reason}` };
}

export async function migrateConfig(executable: string, root: string, file: string): Promise<MigrateResult> {
  const command = resolveOnPath(executable, currentSearchEnvironment());
  return runConfigMigrate((args) => run(command, args, root, 30000), root, file);
}

export async function newFileFormat(knowsMigrate: Promise<boolean>): Promise<ConfigFormat> {
  return (await knowsMigrate) ? 2 : 1;
}
