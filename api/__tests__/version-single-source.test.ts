// ABOUTME: Keeps the version shown in the app and reported by the API equal to package.json.
// ABOUTME: package.json is the only place where the release version is typed.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { APP_VERSION } from "../../src/lib/version";
import { FINAFLOW_VERSION } from "../lib/instance-control";

const packageJson = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../package.json"), "utf8"),
) as { version: string };

describe("release version", () => {
  it("uses package.json in the app and the API", () => {
    expect(APP_VERSION).toBe(packageJson.version);
    expect(FINAFLOW_VERSION).toBe(packageJson.version);
  });
});
