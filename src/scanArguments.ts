import { isMap, isScalar, parseDocument } from "yaml";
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

export function configuredEveryVariant(configText: string | undefined): boolean | undefined {
  if (configText === undefined) {
    return undefined;
  }
  const document = parseDocument(configText);
  if (document.errors.length > 0 || !isMap(document.contents)) {
    return undefined;
  }
  const value: unknown = document.contents.get("every_variant", true);
  return isScalar(value) && typeof value.value === "boolean" ? value.value : undefined;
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
