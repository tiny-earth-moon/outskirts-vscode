import { ConfigSource, configValues } from "./configValues";
import { buildsEveryVariantByDefault, buildsOneVariantWhenAsked } from "./version";

export interface ScanOptions {
  skipBuild?: boolean;
  oneVariant?: boolean;
  project?: readonly string[];
  printResults?: boolean;
  absolutePaths?: boolean;
}

export function buildScanArguments(extra: readonly string[], options: ScanOptions = {}): string[] {
  return [
    "scan",
    "--format",
    "json",
    "--quiet",
    ...(options.skipBuild === true ? ["--skip-build"] : []),
    ...(options.oneVariant === true ? ["--no-every-variant"] : []),
    ...(options.project ?? []),
    ...(options.printResults === true ? ["--no-skip-stdout-results"] : []),
    ...(options.absolutePaths === true ? ["--no-relative-results"] : []),
    ...extra,
  ];
}

export function configuredEveryVariant(config: ConfigSource | undefined): boolean | undefined {
  if (config === undefined) {
    return undefined;
  }
  let value: unknown;
  try {
    value = configValues(config).get("every_variant");
  } catch {
    return undefined;
  }
  return typeof value === "boolean" ? value : undefined;
}

export function scansOneVariantOnSave(version: string | undefined, configEveryVariant: boolean | undefined, extra: readonly string[], onSave: boolean): boolean {
  if (!onSave || version === undefined || !buildsOneVariantWhenAsked(version)) {
    return false;
  }
  if (extra.some((argument) => argument === "--every-variant" || argument === "--no-every-variant")) {
    return false;
  }
  return configEveryVariant ?? buildsEveryVariantByDefault(version);
}
