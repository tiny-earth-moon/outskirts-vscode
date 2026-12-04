import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { readConfigFile } from "./baselineConfig";
import { ConfigSource, configValues } from "./configValues";
import { FixTarget } from "./results";

export function argumentsRedirect(extra: readonly string[]): boolean {
  let skipped = false;
  for (const argument of extra) {
    if (argument === "--skip-stdout-results") {
      skipped = true;
    } else if (argument === "--no-skip-stdout-results") {
      skipped = false;
    }
  }
  return skipped || extra.some((argument) => argument === "--write-results" || argument.startsWith("--write-results="));
}

export function configurationRedirect(config: ConfigSource): boolean {
  const values = configValues(config);
  if (values.get("skip_stdout_results") === true) {
    return true;
  }
  const write = values.get("write_results");
  return typeof write === "string" ? write.trim() !== "" : typeof write === "number";
}

export function configArgument(extra: readonly string[]): string | undefined {
  let configured: string | undefined;
  extra.forEach((argument, index) => {
    if (argument === "--config" && index + 1 < extra.length) {
      configured = extra[index + 1];
    } else if (argument.startsWith("--config=")) {
      configured = argument.slice("--config=".length);
    }
  });
  return configured;
}

export function redirectSources(extra: readonly string[], config: ConfigSource | undefined): FixTarget[] {
  return [
    ...(argumentsRedirect(extra) ? (["arguments"] as const) : []),
    ...(config !== undefined && configurationRedirect(config) ? (["configuration"] as const) : []),
  ];
}

export async function readScanConfig(cwd: string, extra: readonly string[]): Promise<string | undefined> {
  const configured = configArgument(extra);
  if (configured === undefined) {
    return (await readConfigFile(cwd)).text;
  }
  return readFile(path.resolve(cwd, configured), "utf8");
}
