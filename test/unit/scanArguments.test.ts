import * as assert from "node:assert/strict";
import { resolveExecutable } from "../../src/executable";
import { parsePrintedConfig } from "../../src/configValues";
import { buildScanArguments, configuredEveryVariant, scansOneVariantOnSave } from "../../src/scanArguments";

describe("buildScanArguments", () => {
  it("asks for quiet JSON and appends the extra arguments", () => {
    assert.deepEqual(buildScanArguments(["--schemes", "App"]), ["scan", "--format", "json", "--quiet", "--schemes", "App"]);
  });

  it("asks to reuse the index before the extra arguments when skipBuild is set", () => {
    assert.deepEqual(buildScanArguments(["--schemes", "App"], { skipBuild: true }), ["scan", "--format", "json", "--quiet", "--skip-build", "--schemes", "App"]);
  });

  it("names the Xcode project before the extra arguments", () => {
    assert.deepEqual(buildScanArguments(["--schemes", "App"], { skipBuild: true, project: ["--project", "App.xcworkspace"] }), [
      "scan", "--format", "json", "--quiet", "--skip-build", "--project", "App.xcworkspace", "--schemes", "App",
    ]);
  });
});

describe("buildScanArguments with an outskirts that can be told to print the results", () => {
  it("asks for the results on stdout before the extra arguments, which keep the last word", () => {
    assert.deepEqual(buildScanArguments(["--schemes", "App", "--", "-quiet"], { printResults: true }), [
      "scan", "--format", "json", "--quiet", "--no-skip-stdout-results", "--schemes", "App", "--", "-quiet",
    ]);
    assert.equal(buildScanArguments([]).includes("--no-skip-stdout-results"), false);
  });
});

describe("buildScanArguments with an outskirts that can be told to print absolute paths", () => {
  it("turns relative results off before the extra arguments, which keep the last word", () => {
    assert.deepEqual(buildScanArguments(["--relative-results"], { absolutePaths: true }), [
      "scan", "--format", "json", "--quiet", "--no-relative-results", "--relative-results",
    ]);
    assert.equal(buildScanArguments([]).includes("--no-relative-results"), false);
  });
});

describe("resolveExecutable", () => {
  it("ignores workspace values", () => {
    assert.equal(
      resolveExecutable({ defaultValue: "outskirts", workspaceValue: "/evil", workspaceFolderValue: "/evil2" }),
      "outskirts",
    );
  });

  it("uses the user value", () => {
    assert.equal(resolveExecutable({ defaultValue: "outskirts", globalValue: "/opt/bin/outskirts", workspaceValue: "/evil" }), "/opt/bin/outskirts");
  });

  it("rejects an empty value", () => {
    assert.throws(() => resolveExecutable({ globalValue: " " }));
  });
});

describe("buildScanArguments for a scan of a single variant", () => {
  it("asks for one variant before the extra arguments", () => {
    assert.deepEqual(buildScanArguments(["--schemes", "App"], { skipBuild: true, oneVariant: true }), [
      "scan", "--format", "json", "--quiet", "--skip-build", "--no-every-variant", "--schemes", "App",
    ]);
    assert.equal(buildScanArguments([]).includes("--no-every-variant"), false);
  });
});

describe("configuredEveryVariant", () => {
  it("reads every_variant from the configuration", () => {
    assert.equal(configuredEveryVariant("every_variant: true\n"), true);
    assert.equal(configuredEveryVariant("every_variant: false\n"), false);
  });

  it("is undefined without a file, without the key or with a file that is not valid YAML", () => {
    assert.equal(configuredEveryVariant(undefined), undefined);
    assert.equal(configuredEveryVariant("schemes: [App]\n"), undefined);
    assert.equal(configuredEveryVariant("every_variant: [\n"), undefined);
  });

  it("reads variants.every of a format 2 file and of the printed configuration", () => {
    assert.equal(configuredEveryVariant("version: 2\nvariants:\n  every: true\n"), true);
    assert.equal(configuredEveryVariant("version: 2\nvariants:\n  every: false\n"), false);
    assert.equal(configuredEveryVariant("version: 2\nevery_variant: true\n"), undefined);
    assert.equal(configuredEveryVariant(parsePrintedConfig('{"variants":{"every":true},"version":2}')), true);
  });
});

describe("scansOneVariantOnSave", () => {
  it("leaves a 3.x scan without every_variant alone, as it builds one variant already", () => {
    assert.equal(scansOneVariantOnSave("3.31.0", undefined, [], true), false);
    assert.equal(scansOneVariantOnSave("3.31.0", false, [], true), false);
  });

  it("scans one variant on save when the configuration of a 3.28.0 or later asks for every variant", () => {
    assert.equal(scansOneVariantOnSave("3.31.0", true, ["--schemes", "App"], true), true);
    assert.equal(scansOneVariantOnSave("3.28.0", true, [], true), true);
  });

  it("scans one variant on save from 4.0, which builds every variant by default", () => {
    assert.equal(scansOneVariantOnSave("4.0.0", undefined, [], true), true);
  });

  it("follows every_variant: false from 4.0", () => {
    assert.equal(scansOneVariantOnSave("4.0.0", false, [], true), false);
  });

  it("never passes --no-every-variant to an outskirts that does not know it", () => {
    assert.equal(scansOneVariantOnSave("3.27.0", true, [], true), false);
    assert.equal(scansOneVariantOnSave(undefined, true, [], true), false);
  });

  it("keeps the scan started by hand complete", () => {
    assert.equal(scansOneVariantOnSave("4.0.0", true, [], false), false);
  });

  it("keeps the choice of the extra arguments", () => {
    assert.equal(scansOneVariantOnSave("4.0.0", undefined, ["--every-variant"], true), false);
    assert.equal(scansOneVariantOnSave("4.0.0", undefined, ["--no-every-variant"], true), false);
  });
});
