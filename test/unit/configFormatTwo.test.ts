import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { documentFormat, readConfig, readFormatTwoConfig, schemaComment, updateConfig, updateFormatTwoConfig } from "../../src/configDocument";
import { visibleSections } from "../../src/configForm";
import { fetchSchema, knowsConfigMigrate, newFileFormat, Output, RunCommand, runConfigMigrate } from "../../src/configRunner";
import { formatTwoSections, parseFormatTwoSchema, parseSchema, parseSchemaOf } from "../../src/configSchema";

const fixtures = path.join(__dirname, "../../../test/fixtures");
const formatOne = readFileSync(path.join(fixtures, "config-schema.json"), "utf8");
const formatTwo = readFileSync(path.join(fixtures, "config-schema-v2.json"), "utf8");
const schema = parseFormatTwoSchema(formatTwo);
const option = (key: string) => {
  const found = schema.options.find((entry) => entry.key === key);
  assert.ok(found, key);
  return found;
};

describe("parseFormatTwoSchema", () => {
  it("flattens the sections into dotted paths, in the order of the schema", () => {
    assert.equal(schema.format, 2);
    assert.equal(schema.id, "https://outskirts.dev/schemas/config-v2.json");
    assert.ok(schema.options.every((entry) => entry.key === `${entry.section}.${entry.key.split(".")[1] ?? ""}`));
    assert.deepEqual([...new Set(schema.options.map((entry) => entry.section))], [...formatTwoSections]);
    assert.equal(option("project.path").kind, "string");
    assert.equal(option("build.skip").kind, "boolean");
    assert.equal(option("build.cache_max_age_days").defaultValue, 14);
    assert.equal(option("report.color").kind, "enum");
    assert.equal(option("exclude.report").kind, "list");
    assert.ok(!schema.options.some((entry) => ["version", "extends", "overrides"].includes(entry.key)));
  });

  it("resolves the rule states and keeps the built-in index exclusions apart", () => {
    assert.deepEqual(option("rules.unused-import").choices, ["on", "off"]);
    assert.match(option("rules.unused").description, /never referenced/);
    assert.deepEqual(option("exclude.index").defaultValue, []);
    assert.ok((option("exclude.index").builtIn ?? []).length > 0);
  });

  it("refuses a schema without sections and picks the parser by format", () => {
    assert.throws(() => parseFormatTwoSchema(formatOne), /format 2/);
    assert.equal(parseSchemaOf(formatOne, 1).format, 1);
    assert.equal(parseSchemaOf(formatTwo, 2).options.length, schema.options.length);
  });
});

describe("documentFormat", () => {
  it("detects version: 2 and reads everything else as the format 1", () => {
    assert.equal(documentFormat("version: 2\nproject:\n  path: App.xcodeproj\n"), 2);
    assert.equal(documentFormat("strict: true\n"), 1);
    assert.equal(documentFormat("version: 1\n"), 1);
    assert.equal(documentFormat(""), 1);
    assert.equal(documentFormat("- a\n"), 1);
    assert.equal(documentFormat("a: [\n"), 1);
  });
});

describe("readFormatTwoConfig", () => {
  const text = [
    "version: 2",
    "extends: base.yml",
    "project:",
    "  path: App.xcodeproj",
    "  schemes: App",
    "  surprise: 1",
    "build:",
    "  skip: true",
    "rules:",
    "  unused-import: off",
    "exclude:",
    "  report:",
    "    - path: a/**",
    "      kinds: [unused]",
    "mystery: true",
    "",
  ].join("\n");
  const contents = readFormatTwoConfig(text, schema.options);

  it("reads the values at their dotted paths", () => {
    assert.deepEqual(contents.values, {
      "project.path": "App.xcodeproj",
      "project.schemes": ["App"],
      "build.skip": true,
      "rules.unused-import": "off",
    });
  });

  it("keeps the values the form cannot show and the unknown keys apart", () => {
    assert.deepEqual(Object.keys(contents.complex), ["exclude.report"]);
    assert.match(contents.complex["exclude.report"] ?? "", /^exclude:\n {2}report:\n/);
    assert.deepEqual(
      contents.other.map((entry) => entry.key),
      ["extends", "project.surprise", "mystery"],
    );
    assert.equal(contents.other[1]?.text, "project:\n  surprise: 1");
  });

  it("shows the settings grouped by section", () => {
    const shown = visibleSections(schema.options, contents.values, { query: "", modifiedOnly: true });
    assert.deepEqual(
      shown.map((section) => [section.name, section.options.map((entry) => entry.key)]),
      [
        ["project", ["project.path", "project.schemes"]],
        ["build", ["build.skip"]],
        ["rules", ["rules.unused-import"]],
      ],
    );
  });

  it("refuses what is not a mapping or not YAML", () => {
    assert.throws(() => readFormatTwoConfig("a: [\n", schema.options), /not valid YAML/);
    assert.deepEqual(readFormatTwoConfig("version: 2\nproject: App\n", schema.options).other, [{ key: "project", text: "project: App" }]);
  });
});

describe("editing a file of the format 2", () => {
  const options = schema.options;

  it("sets and removes a key inside its section, keeping comments and the other keys", () => {
    const text = [
      "# Header",
      "version: 2",
      "",
      "# The project",
      "project:",
      "  path: App.xcodeproj # inline",
      "  # The schemes",
      "  schemes: [App]",
      "",
      "report:",
      "  strict: false",
      "",
    ].join("\n");
    assert.equal(
      updateConfig(text, options, { "report.strict": true, "project.schemes": ["App", "Kit"] }),
      text.replace("strict: false", "strict: true").replace("schemes: [App]", "schemes:\n    - App\n    - Kit"),
    );
    const removed = updateFormatTwoConfig(text, options, { "project.path": undefined });
    assert.equal(removed, text.replace("  path: App.xcodeproj # inline\n", ""));
    assert.equal(updateFormatTwoConfig(text, options, { "project.path": "App.xcodeproj" }), text);
    assert.equal(updateFormatTwoConfig(text, options, { "report.strict": false }), text.replace("\nreport:\n  strict: false\n", ""));
  });

  it("creates a missing section and removes a section left empty", () => {
    const text = "version: 2\n\n# Reporting\nreport:\n  strict: true\nproject:\n  path: App.xcodeproj\n";
    assert.equal(
      updateFormatTwoConfig(text, options, { "baseline.path": "ci/baseline.json", "rules.unused-import": false }),
      `${text}\nrules:\n  unused-import: false\n\nbaseline:\n  path: ci/baseline.json\n`,
    );
    assert.equal(updateFormatTwoConfig(text, options, { "report.strict": false }), "version: 2\n\n# Reporting\nproject:\n  path: App.xcodeproj\n");
  });

  it("starts a new file with the schema comment and version: 2", () => {
    assert.equal(
      updateFormatTwoConfig("", options, { "report.strict": true }, schemaComment(schema.id)),
      "# yaml-language-server: $schema=https://outskirts.dev/schemas/config-v2.json\n\nversion: 2\n\nreport:\n  strict: true\n",
    );
    assert.equal(updateFormatTwoConfig("", options, {}, undefined), "version: 2\n");
  });

  it("refuses a section that is not a mapping, a key outside a section and a file of the format 1", () => {
    assert.throws(() => updateFormatTwoConfig("version: 2\nproject: App\n", options, { "project.path": "B" }), /project is not a section/);
    assert.throws(() => updateConfig("version: 2\n", parseSchema(formatOne).options, { strict: true }), /strict is not a setting of the format 2/);
    assert.throws(() => updateFormatTwoConfig("strict: true\n", options, { "report.strict": true }), /not of the format 2/);
  });

  it("leaves the format 1 writer as it was", () => {
    const formatOneOptions = parseSchema(formatOne).options;
    assert.equal(updateConfig("quiet: true\n", formatOneOptions, { strict: true }), "quiet: true\nstrict: true\n");
    assert.deepEqual(readConfig("version: 2\n", formatOneOptions).other, [{ key: "version", text: "version: 2" }]);
  });
});

describe("fetchSchema", () => {
  const output = (exitCode: number, stdout = "", stderr = ""): Output => ({ exitCode, stdout, stderr, error: null });
  const recording = (answers: Record<string, Output>): { calls: string[]; run: RunCommand } => {
    const calls: string[] = [];
    return {
      calls,
      run: (args) => {
        const line = args.join(" ");
        calls.push(line);
        return Promise.resolve(answers[line] ?? output(64, "", "Error: Unknown option '--version'"));
      },
    };
  };

  it("asks for the schema of the format 1 when outskirts knows the option", async () => {
    const cli = recording({ "config schema --version 1": output(0, formatOne) });
    const loaded = await fetchSchema(cli.run, 1, "3.32.0");
    assert.equal(loaded.format, 1);
    assert.deepEqual(cli.calls, ["config schema --version 1"]);
  });

  it("falls back to config schema when outskirts does not know --version", async () => {
    const cli = recording({ "config schema": output(0, formatOne) });
    const loaded = await fetchSchema(cli.run, 1, "3.24.0");
    assert.equal(loaded.options.length, parseSchema(formatOne).options.length);
    assert.deepEqual(cli.calls, ["config schema --version 1", "config schema"]);
  });

  it("reads the schema of the format 2 from outskirts only, without a fallback", async () => {
    const cli = recording({ "config schema --version 2": output(0, formatTwo) });
    assert.equal((await fetchSchema(cli.run, 2, "3.32.0")).format, 2);
    const old = recording({});
    await assert.rejects(fetchSchema(old.run, 2, "3.24.0"), /outskirts 3\.24\.0 did not print the schema of the format 2.*Unknown option.*Update outskirts/);
    assert.deepEqual(old.calls, ["config schema --version 2"]);
  });

  it("keeps the error of an outskirts without config schema", async () => {
    await assert.rejects(fetchSchema(recording({}).run, 1, undefined), /^Error: outskirts did not print its configuration schema/);
  });
});

describe("config migrate", () => {
  const output = (exitCode: number, stdout = "", stderr = ""): Output => ({ exitCode, stdout, stderr, error: null });
  const answering = (answer: Output): { calls: string[]; run: RunCommand } => {
    const calls: string[] = [];
    return {
      calls,
      run: (args) => {
        calls.push(args.join(" "));
        return Promise.resolve(answer);
      },
    };
  };

  it("is offered, and new files start in the format 2, only when outskirts knows config migrate --apply", async () => {
    const known = answering(output(0, "USAGE: outskirts config migrate [--apply]\n"));
    assert.equal(await knowsConfigMigrate(known.run), true);
    assert.deepEqual(known.calls, ["config migrate --help"]);
    assert.equal(await knowsConfigMigrate(answering(output(64, "", "Error: Unexpected argument 'migrate'")).run), false);
    assert.equal(await knowsConfigMigrate(answering(output(0, "USAGE: outskirts config <subcommand>\n")).run), false);
    assert.equal(await newFileFormat(Promise.resolve(true)), 2);
    assert.equal(await newFileFormat(Promise.resolve(false)), 1);
  });

  it("rewrites the file in place and reports the error output of a failure", async () => {
    const done = answering(output(0, "", ".outskirts.yml: migrated to version 2\n"));
    assert.deepEqual(await runConfigMigrate(done.run, "/p", ".outskirts.yml"), { state: "migrated" });
    assert.deepEqual(done.calls, ["config migrate --apply --project-root /p --config .outskirts.yml"]);
    assert.deepEqual(await runConfigMigrate(answering(output(1, "", "error: a key cannot be migrated\n")).run, "/p", ".outskirts.yml"), {
      state: "failed",
      message: "outskirts config migrate did not migrate .outskirts.yml: error: a key cannot be migrated",
    });
    assert.match((await runConfigMigrate(answering(output(64)).run, "/p", ".outskirts.yml")).state, /failed/);
  });
});
