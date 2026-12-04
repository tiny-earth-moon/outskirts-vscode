import { Document, isMap, isNode, isScalar, Pair, parseDocument, YAMLMap } from "yaml";
import { ConfigOption, FormValues, formatTwoSections, isDefault, OptionValue, sameValue } from "./configSchema";
import { ConfigFormat, configFormat } from "./configValues";

const format = { lineWidth: 0, flowCollectionPadding: false } as const;

export const configFileNames = [".outskirts.yml", ".outskirts.yaml", ".periphery.yml", ".periphery.yaml"] as const;

export const formatTwoSchemaId = "https://outskirts.dev/schemas/config-v2.json";

export interface OtherKey {
  key: string;
  text: string;
}

export interface ConfigContents {
  values: Record<string, OptionValue>;
  complex: Record<string, string>;
  other: OtherKey[];
}

export function configFileName(existing: readonly string[]): string {
  return configFileNames.find((name) => existing.includes(name)) ?? configFileNames[0];
}

export function schemaComment(schemaId: string | undefined): string | undefined {
  return schemaId === undefined ? undefined : ` yaml-language-server: $schema=${schemaId}`;
}

export function normalizeValue(option: ConfigOption, raw: unknown): OptionValue | undefined {
  switch (option.kind) {
    case "boolean":
      if (typeof raw === "boolean") {
        return raw;
      }
      return raw === "true" ? true : raw === "false" ? false : undefined;
    case "integer":
      return typeof raw === "number" && Number.isInteger(raw) ? raw : undefined;
    case "string":
      return typeof raw === "string" || typeof raw === "number" ? String(raw) : undefined;
    case "enum":
      return typeof raw === "string" && option.choices?.includes(raw) === true ? raw : undefined;
    case "list":
      if (typeof raw === "string" || typeof raw === "number") {
        return [String(raw)];
      }
      if (Array.isArray(raw) && raw.every((entry) => typeof entry === "string" || typeof entry === "number")) {
        return raw.map(String);
      }
      return undefined;
  }
}

function parse(text: string): Document {
  const document = parseDocument(text);
  const error = document.errors.at(0);
  if (error !== undefined) {
    throw new Error(`The configuration file is not valid YAML: ${error.message}`);
  }
  if (document.contents !== null && !isMap(document.contents)) {
    throw new Error("The configuration file is not a mapping of options.");
  }
  return document;
}

export function documentFormat(text: string): ConfigFormat {
  const document = parseDocument(text);
  if (document.errors.length > 0 || !isMap(document.contents)) {
    return 1;
  }
  const data: unknown = document.toJS();
  return typeof data === "object" && data !== null ? configFormat(data as Record<string, unknown>) : 1;
}

export function readFormatTwoConfig(text: string, options: readonly ConfigOption[]): ConfigContents {
  const document = parse(text);
  const contents: ConfigContents = { values: {}, complex: {}, other: [] };
  if (!isMap(document.contents)) {
    return contents;
  }
  const known = new Set(options.map((option) => option.key));
  for (const option of options) {
    const path = option.key.split(".");
    if (!document.hasIn(path)) {
      continue;
    }
    const raw = toJson(document.getIn(path, true));
    const value = normalizeValue(option, raw);
    if (value === undefined) {
      contents.complex[option.key] = new Document({ [path[0]]: { [path[1]]: raw } }).toString(format).trimEnd();
    } else {
      contents.values[option.key] = value;
    }
  }
  for (const pair of document.contents.items) {
    const section = keyOf(pair);
    if (section === "version") {
      continue;
    }
    const raw = toJson(pair.value);
    if (!(formatTwoSections as readonly string[]).includes(section) || !isMap(pair.value)) {
      contents.other.push({ key: section, text: pairText(section, raw) });
      continue;
    }
    for (const nested of pair.value.items) {
      const key = `${section}.${keyOf(nested)}`;
      if (!known.has(key)) {
        contents.other.push({ key, text: new Document({ [section]: { [keyOf(nested)]: toJson(nested.value) } }).toString(format).trimEnd() });
      }
    }
  }
  return contents;
}

export function readConfig(text: string, options: readonly ConfigOption[]): ConfigContents {
  const document = parse(text);
  const byKey = new Map(options.map((option) => [option.key, option]));
  const contents: ConfigContents = { values: {}, complex: {}, other: [] };
  if (!isMap(document.contents)) {
    return contents;
  }
  for (const pair of document.contents.items) {
    const key = keyOf(pair);
    const raw = toJson(pair.value);
    const text = pairText(key, raw);
    const option = byKey.get(key);
    if (option === undefined) {
      contents.other.push({ key, text });
      continue;
    }
    const value = normalizeValue(option, raw);
    if (value === undefined) {
      contents.complex[key] = text;
    } else {
      contents.values[key] = value;
    }
  }
  return contents;
}

function pairText(key: string, raw: unknown): string {
  const document = new Document({ [key]: raw });
  return document.toString(format).trimEnd();
}

export function updateConfig(
  text: string,
  options: readonly ConfigOption[],
  values: FormValues,
  header?: string,
): string {
  const document = parse(text);
  if (isMap(document.contents) && document.contents.get("version") === 2) {
    return updateFormatTwoConfig(text, options, values, header);
  }
  if (!isMap(document.contents)) {
    document.contents = document.createNode({});
    if (text.trim() === "" && header !== undefined) {
      document.commentBefore = header;
    }
  }
  const map = document.contents;
  if (!isMap(map)) {
    throw new Error("The configuration file is not a mapping of options.");
  }
  let changed = false;
  for (const option of options) {
    if (!(option.key in values)) {
      continue;
    }
    const wanted = values[option.key];
    if (isDefault(option, wanted)) {
      if (removePair(map, option.key)) {
        changed = true;
      }
      continue;
    }
    const current = map.has(option.key) ? normalizeValue(option, toJson(map.get(option.key, true))) : undefined;
    if (!sameValue(current, wanted)) {
      map.set(option.key, Array.isArray(wanted) ? document.createNode(wanted) : wanted);
      changed = true;
    }
  }
  if (!changed && text.trim() !== "") {
    return text;
  }
  const output = document.toString(format);
  return map.items.length === 0 ? output.replace(/^\{\}\n?$/m, "").replace(/\n+$/, "\n").replace(/^\n$/, "") : output;
}

function sectionPath(key: string): [section: string, name: string] {
  const dot = key.indexOf(".");
  if (dot <= 0 || dot === key.length - 1) {
    throw new Error(`${key} is not a setting of the format 2, which lives in a section (section.key).`);
  }
  return [key.slice(0, dot), key.slice(dot + 1)];
}

export function updateFormatTwoConfig(
  text: string,
  options: readonly ConfigOption[],
  values: FormValues,
  header?: string,
): string {
  const document = parse(text);
  if (!isMap(document.contents)) {
    document.contents = document.createNode({});
    if (text.trim() === "" && header !== undefined) {
      document.commentBefore = header;
    }
  }
  const map = document.contents;
  if (!isMap(map)) {
    throw new Error("The configuration file is not a mapping of options.");
  }
  let changed = false;
  if (map.items.length === 0) {
    map.items.push(document.createPair("version", 2));
    changed = true;
  } else if (map.get("version") !== 2) {
    throw new Error("The configuration file is not of the format 2 (version: 2).");
  }
  for (const option of options) {
    if (!(option.key in values)) {
      continue;
    }
    const [section, name] = sectionPath(option.key);
    const wanted = values[option.key];
    const existing: unknown = map.get(section, true);
    if (existing !== undefined && existing !== null && !isMap(existing)) {
      throw new Error(`${section} is not a section of settings: change it in the file directly.`);
    }
    if (isDefault(option, wanted)) {
      if (isMap(existing) && removePair(existing, name)) {
        changed = true;
        if (existing.items.length === 0) {
          removeSection(map, section, existing);
        }
      }
      continue;
    }
    const current = isMap(existing) && existing.has(name) ? normalizeValue(option, toJson(existing.get(name, true))) : undefined;
    if (sameValue(current, wanted)) {
      continue;
    }
    const node = Array.isArray(wanted) ? document.createNode(wanted) : wanted;
    if (isMap(existing)) {
      existing.set(name, node);
    } else {
      const pair = document.createPair(section, { [name]: node });
      if (isNode(pair.key) && map.items.length > 0) {
        pair.key.spaceBefore = true;
      }
      removePair(map, section);
      map.items.push(pair);
    }
    changed = true;
  }
  if (!changed && text.trim() !== "") {
    return text;
  }
  return document.toString(format);
}

function removeSection(map: YAMLMap, section: string, values: YAMLMap): void {
  const pair = map.items.find((item) => keyOf(item) === section);
  const kept = values.comment;
  if (pair !== undefined && isNode(pair.key) && kept !== undefined && kept !== null) {
    pair.key.commentBefore = pair.key.commentBefore === undefined || pair.key.commentBefore === null ? kept : `${pair.key.commentBefore}\n${kept}`;
  }
  removePair(map, section);
}

function keyOf(pair: Pair): string {
  return isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
}

function removePair(map: YAMLMap, key: string): boolean {
  const index = map.items.findIndex((pair) => keyOf(pair) === key);
  const pair = map.items.at(index);
  if (index === -1 || pair === undefined) {
    return false;
  }
  map.items.splice(index, 1);
  const comment = isNode(pair.key) ? pair.key.commentBefore : undefined;
  if (comment !== undefined && comment !== null) {
    const next = map.items.at(index)?.key;
    if (isNode(next)) {
      const separator = next.spaceBefore === true ? "\n\n" : "\n";
      next.commentBefore = next.commentBefore === undefined || next.commentBefore === null ? comment : `${comment}${separator}${next.commentBefore}`;
      next.spaceBefore = isNode(pair.key) ? pair.key.spaceBefore : undefined;
    } else {
      map.comment = map.comment === undefined || map.comment === null ? comment : `${map.comment}\n${comment}`;
    }
  }
  return true;
}

function toJson(node: unknown): unknown {
  return (node as { toJSON?: () => unknown } | undefined)?.toJSON?.() ?? null;
}
