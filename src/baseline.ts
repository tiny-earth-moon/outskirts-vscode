import * as path from "node:path";
import { formatTwoSchemaId, schemaComment, updateConfig, updateFormatTwoConfig } from "./configDocument";
import { ConfigOption } from "./configSchema";
import { ConfigFormat, ConfigSource, configValues, formatTwoPath } from "./configValues";

export const defaultBaselineFile = ".outskirts-baseline.json";

export const baselineOption: ConfigOption = { key: "baseline", section: "", description: "", kind: "string", defaultValue: undefined };

export const formatTwoBaselineOption: ConfigOption = { key: formatTwoPath("baseline"), section: "baseline", description: "", kind: "string", defaultValue: undefined };

export function withBaselineKey(text: string | undefined, newFileFormat: ConfigFormat, value: string | undefined): string {
  if (text === undefined) {
    return newFileFormat === 2
      ? updateFormatTwoConfig("", [formatTwoBaselineOption], { [formatTwoBaselineOption.key]: value }, schemaComment(formatTwoSchemaId))
      : updateConfig("", [baselineOption], { baseline: value });
  }
  const formatTwo = configValues(text).format === 2;
  const option = formatTwo ? formatTwoBaselineOption : baselineOption;
  return updateConfig(text, [option], { [option.key]: value });
}

export function configuredBaseline(config: ConfigSource): string | undefined {
  const value = configValues(config).get("baseline");
  if (typeof value !== "string" && typeof value !== "number") {
    return undefined;
  }
  const text = String(value).trim();
  return text === "" ? undefined : text;
}

export function baselinePath(root: string, configured: string | undefined): string {
  return path.resolve(root, configured ?? defaultBaselineFile);
}

export function configValue(root: string, file: string): string {
  const relative = path.relative(root, file);
  return relative.startsWith("..") || path.isAbsolute(relative) ? file : relative.split(path.sep).join("/");
}

export function acceptArguments(file: string): string[] {
  return ["--write-baseline", file];
}

export function usesBaseline(configured: string | undefined, extra: readonly string[]): boolean {
  return configured !== undefined || extra.some((argument) => argument === "--baseline" || argument.startsWith("--baseline="));
}

export function withBaseline(text: string, baselined: boolean): string {
  return baselined ? `${text} · baseline` : text;
}

export function newSinceBaselineText(total: number, baselined: boolean): string | undefined {
  return baselined ? `${String(total)} new since baseline` : undefined;
}
