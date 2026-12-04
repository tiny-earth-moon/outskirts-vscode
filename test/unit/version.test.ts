import * as assert from "node:assert/strict";
import { buildsEveryVariantByDefault, buildsOneVariantWhenAsked, parseVersion, printsAbsolutePathsWhenAsked, printsResultsWhenAsked } from "../../src/version";

describe("parseVersion", () => {
  it("reads a bare version", () => {
    assert.equal(parseVersion("3.24.0\n"), "3.24.0");
  });

  it("reads a version after a name and keeps a pre-release suffix", () => {
    assert.equal(parseVersion("outskirts 3.25.0-beta.1\nmore"), "3.25.0-beta.1");
  });

  it("rejects an output without a version", () => {
    assert.equal(parseVersion(""), undefined);
    assert.equal(parseVersion("{\"results\": []}"), undefined);
  });
});

describe("printsResultsWhenAsked", () => {
  it("is false up to 3.24.0, which rejects --no-skip-stdout-results", () => {
    for (const version of ["3.24.0", "3.23.1", "3.9", "2.99.99", "nope"]) {
      assert.equal(printsResultsWhenAsked(version), false, version);
    }
  });

  it("is true after 3.24.0", () => {
    for (const version of ["3.24.1", "3.25.0-beta.1", "3.30", "4.0.0"]) {
      assert.equal(printsResultsWhenAsked(version), true, version);
    }
  });
});

describe("printsAbsolutePathsWhenAsked", () => {
  it("is true from 3.13.3, the first to accept --no-relative-results", () => {
    for (const version of ["3.13.3", "3.14.0", "3.24.0", "4.0.0"]) {
      assert.equal(printsAbsolutePathsWhenAsked(version), true, version);
    }
    for (const version of ["3.13.2", "3.9", "2.99.99", "nope"]) {
      assert.equal(printsAbsolutePathsWhenAsked(version), false, version);
    }
  });
});

describe("buildsOneVariantWhenAsked", () => {
  it("is true from 3.28.0, the first to accept --no-every-variant", () => {
    for (const version of ["3.28.0", "3.28", "3.32.0", "4.0.0"]) {
      assert.equal(buildsOneVariantWhenAsked(version), true, version);
    }
    for (const version of ["3.27.9", "3.24.1", "2.99.99", "nope"]) {
      assert.equal(buildsOneVariantWhenAsked(version), false, version);
    }
  });
});

describe("buildsEveryVariantByDefault", () => {
  it("is true from 4.0.0, which builds every variant unless told otherwise", () => {
    for (const version of ["4.0.0", "4.1", "5.0.0"]) {
      assert.equal(buildsEveryVariantByDefault(version), true, version);
    }
    for (const version of ["3.99.0", "3.28.0", "nope"]) {
      assert.equal(buildsEveryVariantByDefault(version), false, version);
    }
  });
});
