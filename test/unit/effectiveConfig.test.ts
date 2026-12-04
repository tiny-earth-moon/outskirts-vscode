import * as assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEffectiveConfig } from "../../src/effectiveConfig";

function script(folder: string, body: string): string {
  const file = join(folder, "outskirts");
  writeFileSync(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  return file;
}

const unknownCommand = "process.stderr.write(\"Error: Unknown option '--format'\\n\"); process.exit(64);";

describe("readEffectiveConfig", function () {
  if (process.platform === "win32") {
    return;
  }

  let folder: string;
  let lines: string[];
  const log = (line: string) => {
    lines.push(line);
  };

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "outskirts-effective-"));
    lines = [];
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it("takes the configuration in effect from outskirts config print --format json", async () => {
    writeFileSync(join(folder, ".outskirts.yml"), "version: 2\nextends: shared.yml\n");
    const calls = join(folder, "calls");
    const executable = script(folder, [
      `require("node:fs").appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n");`,
      `process.stdout.write(JSON.stringify({ version: 2, project: { path: "App.xcodeproj" }, baseline: { path: "b.json" } }));`,
    ].join("\n"));
    const effective = await readEffectiveConfig(executable, folder, ["--config", "ci.yml"], "4.0.0", log);
    assert.ok("values" in effective && effective.values !== undefined);
    assert.equal(effective.values.source, "outskirts");
    assert.equal(effective.values.get("project"), "App.xcodeproj");
    assert.equal(effective.values.get("baseline"), "b.json");
    assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), ["config print --format json --config ci.yml"]);
    assert.deepEqual(lines, []);
  });

  it("reads the file itself when outskirts has no config print, and stops asking that version", async () => {
    writeFileSync(join(folder, ".outskirts.yml"), "baseline: ci/baseline.json\nevery_variant: true\n");
    const calls = join(folder, "calls");
    const executable = script(folder, `require("node:fs").appendFileSync(${JSON.stringify(calls)}, "x\\n");\n${unknownCommand}`);
    for (let index = 0; index < 2; index++) {
      const effective = await readEffectiveConfig(executable, folder, [], "3.32.0", log);
      assert.ok("values" in effective && effective.values !== undefined);
      assert.equal(effective.values.source, "file");
      assert.equal(effective.values.format, 1);
      assert.equal(effective.values.get("baseline"), "ci/baseline.json");
      assert.equal(effective.values.get("every_variant"), true);
    }
    assert.equal(readFileSync(calls, "utf8"), "x\n");
    assert.deepEqual(lines, []);
  });

  it("reads a format 2 file itself when outskirts has no config print", async () => {
    writeFileSync(join(folder, ".outskirts.yml"), "version: 2\nreport:\n  skip_stdout: true\n");
    const effective = await readEffectiveConfig(script(folder, unknownCommand), folder, [], "3.32.1", log);
    assert.ok("values" in effective && effective.values !== undefined);
    assert.equal(effective.values.format, 2);
    assert.equal(effective.values.get("skip_stdout_results"), true);
  });

  it("falls back on the file, with a line in the output, when config print fails otherwise", async () => {
    writeFileSync(join(folder, ".outskirts.yml"), "version: 2\nreport:\n  write: out.json\n");
    const executable = script(folder, 'process.stderr.write(".outskirts.yml:2:3: unknown key\\n"); process.exit(2);');
    const effective = await readEffectiveConfig(executable, folder, [], "4.0.0", log);
    assert.ok("values" in effective && effective.values !== undefined);
    assert.equal(effective.values.get("write_results"), "out.json");
    assert.deepEqual(lines, ["outskirts config print failed, reading the configuration file instead: .outskirts.yml:2:3: unknown key"]);
  });

  it("gives no values without a file, and the error of a file that is not valid YAML", async () => {
    const executable = script(folder, unknownCommand);
    assert.deepEqual(await readEffectiveConfig(executable, folder, [], "3.32.2", log), { values: undefined });
    writeFileSync(join(folder, ".outskirts.yml"), "a: [\n");
    const effective = await readEffectiveConfig(executable, folder, [], "3.32.2", log);
    assert.ok("error" in effective);
    assert.match(effective.error.message, /not valid YAML/);
  });
});
