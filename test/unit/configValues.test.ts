import * as assert from "node:assert/strict";
import { ConfigKey, configFormat, configValues, formatTwoPath, parseConfigText, parsePrintedConfig } from "../../src/configValues";

const formatOne: Record<ConfigKey, [string, unknown]> = {
  project: ["project: App.xcodeproj\n", "App.xcodeproj"],
  generic_project_config: ["generic_project_config: project.json\n", "project.json"],
  every_variant: ["every_variant: true\n", true],
  write_results: ["write_results: out.json\n", "out.json"],
  skip_stdout_results: ["skip_stdout_results: true\n", true],
  baseline: ["baseline: ci/baseline.json\n", "ci/baseline.json"],
};

const formatTwo: Record<ConfigKey, [string, unknown]> = {
  project: ["project:\n  path: App.xcodeproj\n", "App.xcodeproj"],
  generic_project_config: ["project:\n  generic_config: project.json\n", "project.json"],
  every_variant: ["variants:\n  every: true\n", true],
  write_results: ["report:\n  write: out.json\n", "out.json"],
  skip_stdout_results: ["report:\n  skip_stdout: true\n", true],
  baseline: ["baseline:\n  path: ci/baseline.json\n", "ci/baseline.json"],
};

const keys = Object.keys(formatOne) as ConfigKey[];

describe("configFormat", () => {
  it("reads the format 2 only from version: 2, the format 1 otherwise", () => {
    assert.equal(parseConfigText("version: 2\nreport:\n  strict: true\n").format, 2);
    assert.equal(parseConfigText("version: 1\nretain_public: true\n").format, 1);
    assert.equal(parseConfigText("retain_public: true\n").format, 1);
    assert.equal(parseConfigText("").format, 1);
    assert.equal(configFormat({ version: "2" }), 1);
  });
});

describe("parseConfigText", () => {
  it("reads each key of the format 1 at the top level", () => {
    for (const key of keys) {
      const [text, value] = formatOne[key];
      const values = parseConfigText(text);
      assert.equal(values.get(key), value, key);
      assert.equal(values.has(key), true, key);
      assert.equal(values.source, "file");
    }
  });

  it("reads each key of the format 2 in its section", () => {
    for (const key of keys) {
      const [text, value] = formatTwo[key];
      const values = parseConfigText(`version: 2\n${text}`);
      assert.equal(values.get(key), value, formatTwoPath(key));
      assert.equal(values.has(key), true, formatTwoPath(key));
    }
  });

  it("does not read a key of one format in a file of the other", () => {
    for (const key of keys) {
      assert.notEqual(parseConfigText(formatTwo[key][0]).get(key), formatTwo[key][1], key);
      assert.equal(parseConfigText(`version: 2\n${formatOne[key][0]}`).has(key), false, key);
    }
  });

  it("finds a key without a value, and no key in a missing or scalar section", () => {
    assert.equal(parseConfigText("project:\n").has("project"), true);
    assert.equal(parseConfigText("version: 2\nproject:\n  path:\n").has("project"), true);
    assert.equal(parseConfigText("version: 2\nproject:\n  schemes: [App]\n").has("project"), false);
    assert.equal(parseConfigText("version: 2\nproject: App.xcodeproj\n").has("project"), false);
    assert.equal(parseConfigText("version: 2\n").get("baseline"), undefined);
  });

  it("reads a document that is not a map as empty, and rejects invalid YAML", () => {
    assert.equal(parseConfigText("- a\n").has("project"), false);
    assert.throws(() => parseConfigText("a: [\n"), /not valid YAML/);
  });
});

describe("parsePrintedConfig", () => {
  it("reads the JSON of outskirts config print as the format 2", () => {
    const values = parsePrintedConfig('{\n  "baseline" : {\n    "path" : "ci/baseline.json"\n  },\n  "variants" : {\n    "every" : false\n  },\n  "version" : 2\n}\n');
    assert.equal(values.format, 2);
    assert.equal(values.source, "outskirts");
    assert.equal(values.get("baseline"), "ci/baseline.json");
    assert.equal(values.get("every_variant"), false);
    assert.equal(values.has("project"), false);
  });

  it("rejects output that is not a format 2 object", () => {
    assert.throws(() => parsePrintedConfig("{}"), /format 2/);
    assert.throws(() => parsePrintedConfig("[]"), /format 2/);
    assert.throws(() => parsePrintedConfig("Usage"));
  });

  it("passes values through configValues untouched", () => {
    const values = parsePrintedConfig('{"version":2}');
    assert.equal(configValues(values), values);
    assert.equal(configValues("baseline: b.json\n").get("baseline"), "b.json");
  });
});
