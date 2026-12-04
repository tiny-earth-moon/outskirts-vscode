import { isMap, parseDocument } from "yaml";

export type ConfigKey = "project" | "generic_project_config" | "every_variant" | "write_results" | "skip_stdout_results" | "baseline";

export type ConfigFormat = 1 | 2;

const formatTwoPaths: Readonly<Record<ConfigKey, readonly [section: string, key: string]>> = {
  project: ["project", "path"],
  generic_project_config: ["project", "generic_config"],
  every_variant: ["variants", "every"],
  write_results: ["report", "write"],
  skip_stdout_results: ["report", "skip_stdout"],
  baseline: ["baseline", "path"],
};

export interface ConfigValues {
  readonly format: ConfigFormat;
  readonly source: "file" | "outskirts";
  has(key: ConfigKey): boolean;
  get(key: ConfigKey): unknown;
}

export type ConfigSource = string | ConfigValues;

export function formatTwoPath(key: ConfigKey): string {
  return formatTwoPaths[key].join(".");
}

export function configFormat(data: Readonly<Record<string, unknown>>): ConfigFormat {
  return data.version === 2 ? 2 : 1;
}

export function parseConfigText(text: string): ConfigValues {
  const document = parseDocument(text);
  const error = document.errors.at(0);
  if (error !== undefined) {
    throw new Error(`The configuration file is not valid YAML: ${error.message}`);
  }
  const data: unknown = isMap(document.contents) ? document.toJS() : {};
  return valuesOf(isRecord(data) ? data : {}, "file");
}

export function parsePrintedConfig(stdout: string): ConfigValues {
  const data: unknown = JSON.parse(stdout);
  if (!isRecord(data) || data.version !== 2) {
    throw new Error("outskirts config print did not print a configuration of the format 2.");
  }
  return valuesOf(data, "outskirts");
}

export function configValues(source: ConfigSource): ConfigValues {
  return typeof source === "string" ? parseConfigText(source) : source;
}

function valuesOf(data: Readonly<Record<string, unknown>>, source: ConfigValues["source"]): ConfigValues {
  const format = configFormat(data);
  const slot = (key: ConfigKey): [Readonly<Record<string, unknown>>, string] | undefined => {
    if (format === 1) {
      return [data, key];
    }
    const [section, name] = formatTwoPaths[key];
    const values = data[section];
    return isRecord(values) ? [values, name] : undefined;
  };
  return {
    format,
    source,
    has: (key) => {
      const found = slot(key);
      return found !== undefined && Object.hasOwn(found[0], found[1]);
    },
    get: (key) => {
      const found = slot(key);
      return found !== undefined && Object.hasOwn(found[0], found[1]) ? found[0][found[1]] : undefined;
    },
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
