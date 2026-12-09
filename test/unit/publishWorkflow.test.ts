import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";

const root = path.join(__dirname, "../../..");
const workflow = readFileSync(path.join(root, ".github/workflows/publish.yml"), "utf8");
type Lock = { lockfileVersion: number; packages: Record<string, { version?: string } | undefined> };
type Manifest = { devDependencies: Record<string, string>; overrides: Record<string, string> };
const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8")) as Lock;
const project = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as Manifest;
const tools = JSON.parse(readFileSync(path.join(root, ".github/publish-tools/package.json"), "utf8")) as Manifest;
const toolsLock = JSON.parse(readFileSync(path.join(root, ".github/publish-tools/package-lock.json"), "utf8")) as Lock;

function jobs(text: string): Map<string, string> {
  const result = new Map<string, string>();
  const body = text.slice(text.indexOf("\njobs:\n"));
  const parts = body.split(/^ {2}([\w-]+):\n/m).slice(1);
  for (let index = 0; index + 1 < parts.length; index += 2) {
    result.set(parts[index], parts[index + 1]);
  }
  return result;
}

describe("publish workflow", () => {
  const all = jobs(workflow);
  const publishing = [...all].filter(([, body]) => /id-token:\s*write/.test(body));

  it("has the publishing jobs, and only they hold the OIDC token", () => {
    assert.deepEqual(publishing.map(([name]) => name).sort(), ["marketplace", "open-vsx"]);
  });

  it("installs only the publishing tools, from their lockfile, where the OIDC token is", () => {
    for (const [name, body] of publishing) {
      assert.doesNotMatch(body, /\bnpx\b|cache: npm/, name);
      const installs = [...body.matchAll(/npm (ci|install|i)\b.*/g)].map((match) => match[0].trim());
      assert.deepEqual(installs, ["npm ci --ignore-scripts"], name);
      assert.match(body, /npm ci --ignore-scripts\n\s+working-directory: \.github\/publish-tools\n/, name);
      assert.match(body, /sparse-checkout: \.github\/publish-tools\n/, name);
      assert.ok(body.indexOf("actions/checkout") < body.indexOf("actions/download-artifact"), name);
    }
  });

  it("runs only the publishing tools of .github/publish-tools", () => {
    for (const [name, body] of publishing) {
      const calls = [...body.matchAll(/(\S*node_modules\/\.bin\/\S+)/g)].map((match) => match[1]);
      assert.ok(calls.length > 0, name);
      for (const call of calls) {
        assert.ok(["vsce", "ovsx"].some((tool) => call === `.github/publish-tools/node_modules/.bin/${tool}`), `${name}: ${call}`);
      }
    }
  });

  it("pins the publishing tools at the versions of the project", () => {
    for (const tool of ["@vscode/vsce", "ovsx"]) {
      const version = lock.packages[`node_modules/${tool}`]?.version;
      assert.equal(tools.devDependencies[tool], version, tool);
      assert.equal(toolsLock.packages[`node_modules/${tool}`]?.version, version, tool);
    }
    assert.deepEqual(Object.keys(tools.devDependencies).sort(), ["@vscode/vsce", "ovsx"]);
    assert.equal(toolsLock.lockfileVersion, 3);
  });

  it("mirrors the overrides of the project that apply to the publishing tools", () => {
    for (const [dependency, version] of Object.entries(tools.overrides)) {
      assert.equal(project.overrides[dependency], version, dependency);
    }
    for (const [dependency, version] of Object.entries(project.overrides)) {
      if (toolsLock.packages[`node_modules/${dependency}`] !== undefined) {
        assert.equal(tools.overrides[dependency], version, dependency);
      }
    }
  });
});
