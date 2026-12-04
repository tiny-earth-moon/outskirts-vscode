import type { ConfigFormat } from "./configValues";

export type OptionKind = "boolean" | "string" | "integer" | "list" | "enum";

export type OptionValue = boolean | string | number | readonly string[];

export type FormValues = Readonly<Record<string, OptionValue | undefined>>;

export interface ConfigOption {
  key: string;
  section: string;
  description: string;
  kind: OptionKind;
  defaultValue: OptionValue | undefined;
  choices?: readonly string[];
  acceptsList?: boolean;
  builtIn?: readonly string[];
}

export interface ConfigSchema {
  id: string | undefined;
  format: ConfigFormat;
  options: readonly ConfigOption[];
}

export const formatTwoSections = ["project", "build", "exclude", "rules", "retain", "analysis", "report", "baseline", "variants"] as const;

export const sections = [
  "Project & build",
  "Targets & files",
  "Retention",
  "Analysis",
  "String Catalogs",
  "Reporting & output",
  "Advanced",
] as const;

const sectionKeys: Readonly<Record<string, readonly string[]>> = {
  "Project & build": [
    "project",
    "schemes",
    "build_arguments",
    "xcode_list_arguments",
    "skip_build",
    "skip_schemes_validation",
    "clean_build",
    "index_store_path",
    "derived_data_path",
    "strict_index",
    "strict_index_coverage",
    "index_built_from",
    "cache_max_age_days",
    "cache_max_size_gb",
    "json_package_manifest_path",
    "generic_project_config",
  ],
  "Targets & files": [
    "exclude_targets",
    "exclude_tests",
    "index_exclude",
    "report_exclude",
    "report_include",
    "retain_files",
    "external_test_case_classes",
    "changed_since",
    "changed_lines",
  ],
  "String Catalogs": ["disable_unused_localized_string_analysis", "retain_runtime_localized_keys"],
  "Reporting & output": [
    "format",
    "color",
    "quiet",
    "verbose",
    "strict",
    "relative_results",
    "relative_results_base",
    "baseline",
    "write_baseline",
    "prune_baseline",
    "strict_baseline",
    "write_results",
    "skip_stdout_results",
  ],
  Retention: ["no_retain_spi", "external_encodable_protocols", "external_codable_protocols", "disable_platform_conditional_retention"],
  Advanced: ["disable_update_check"],
};

const additiveKeys = new Set(["index_exclude"]);

export function isAdditive(key: string, description: string): boolean {
  return additiveKeys.has(key) || /\badded to the (?:default|built-in)/i.test(description);
}

const sectionPrefixes: readonly (readonly [string, string])[] = [
  ["localized_string_", "String Catalogs"],
  ["retain_", "Retention"],
  ["enable_", "Analysis"],
  ["disable_", "Analysis"],
  ["detect_", "Analysis"],
  ["report_", "Analysis"],
  ["superfluous_", "Analysis"],
];

export function sectionOf(key: string): string {
  for (const [section, keys] of Object.entries(sectionKeys)) {
    if (keys.includes(key)) {
      return section;
    }
  }
  return sectionPrefixes.find(([prefix]) => key.startsWith(prefix))?.[1] ?? "Advanced";
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function types(property: Json): string[] {
  const type = property.type;
  if (typeof type === "string") {
    return [type];
  }
  return Array.isArray(type) ? type.filter((entry): entry is string => typeof entry === "string") : [];
}

function hasArrayAlternative(property: Json): boolean {
  const alternatives = property.oneOf ?? property.anyOf;
  return Array.isArray(alternatives) && alternatives.some((alternative) => isObject(alternative) && types(alternative).includes("array"));
}

function kindOf(property: Json): OptionKind | undefined {
  const declared = types(property);
  if (Array.isArray(property.enum) && property.enum.every((choice) => typeof choice === "string")) {
    return "enum";
  }
  if (declared.includes("boolean")) {
    return "boolean";
  }
  if (declared.includes("array") || hasArrayAlternative(property)) {
    return "list";
  }
  if (declared.includes("integer") || declared.includes("number")) {
    return "integer";
  }
  if (declared.includes("string")) {
    return "string";
  }
  return undefined;
}

function defaultOf(kind: OptionKind, value: unknown): OptionValue | undefined {
  switch (kind) {
    case "boolean":
      return typeof value === "boolean" ? value : false;
    case "integer":
      return typeof value === "number" && Number.isInteger(value) ? value : undefined;
    case "list":
      return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
    case "string":
    case "enum":
      return typeof value === "string" ? value : undefined;
  }
}

function optionOf(key: string, section: string, property: Json): ConfigOption | undefined {
  const kind = kindOf(property);
  if (kind === undefined) {
    return undefined;
  }
  const option: ConfigOption = {
    key,
    section,
    description: typeof property.description === "string" ? property.description : "",
    kind,
    defaultValue: defaultOf(kind, property.default),
  };
  if (kind === "enum") {
    option.choices = (property.enum as string[]).slice();
  }
  if (kind === "boolean" && types(property).includes("array")) {
    option.acceptsList = true;
  }
  if (kind === "list" && Array.isArray(option.defaultValue) && option.defaultValue.length > 0 && isAdditive(key, option.description)) {
    option.builtIn = option.defaultValue;
    option.defaultValue = [];
  }
  return option;
}

function parseObject(text: string): Json & { properties: Json } {
  const parsed: unknown = JSON.parse(text);
  if (!isObject(parsed) || !isObject(parsed.properties)) {
    throw new Error("The configuration schema has no properties.");
  }
  return parsed as Json & { properties: Json };
}

function schemaId(parsed: Json): string | undefined {
  return typeof parsed.$id === "string" ? parsed.$id : undefined;
}

export function parseSchema(text: string): ConfigSchema {
  const parsed = parseObject(text);
  const options: ConfigOption[] = [];
  for (const [key, property] of Object.entries(parsed.properties)) {
    const option = isObject(property) ? optionOf(key, sectionOf(key), property) : undefined;
    if (option !== undefined) {
      options.push(option);
    }
  }
  return { id: schemaId(parsed), format: 1, options };
}

function resolved(property: Json, definitions: Json): Json {
  const reference = property.$ref;
  if (typeof reference !== "string" || !reference.startsWith("#/definitions/")) {
    return property;
  }
  const target = definitions[reference.slice("#/definitions/".length)];
  return isObject(target) ? { ...target, ...property, description: property.description ?? target.description } : property;
}

export function parseFormatTwoSchema(text: string): ConfigSchema {
  const parsed = parseObject(text);
  const definitions = isObject(parsed.definitions) ? parsed.definitions : {};
  const options: ConfigOption[] = [];
  for (const [section, value] of Object.entries(parsed.properties)) {
    if (!isObject(value) || !isObject(value.properties)) {
      continue;
    }
    for (const [name, property] of Object.entries(value.properties)) {
      const option = isObject(property) ? optionOf(`${section}.${name}`, section, resolved(property, definitions)) : undefined;
      if (option !== undefined) {
        options.push(option);
      }
    }
  }
  if (options.length === 0) {
    throw new Error("The configuration schema of the format 2 has no sections.");
  }
  return { id: schemaId(parsed), format: 2, options };
}

export function parseSchemaOf(text: string, format: ConfigFormat): ConfigSchema {
  return format === 2 ? parseFormatTwoSchema(text) : parseSchema(text);
}

export function sameValue(a: OptionValue | undefined, b: OptionValue | undefined): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((entry, index) => entry === b[index]);
  }
  return a === b;
}

export function isDefault(option: ConfigOption, value: OptionValue | undefined): boolean {
  if (value === undefined || value === "") {
    return true;
  }
  if (option.defaultValue === undefined) {
    return Array.isArray(value) && value.length === 0;
  }
  return sameValue(value, option.defaultValue);
}
