import { describe, expect, it } from "vitest";

import {
  isAbsolutePath,
  isPathInside,
  joinAbsolutePath,
  normalizeAbsolutePath,
  toFileUri,
} from "../uri";

describe("toFileUri", () => {
  it("builds a file:/// URI for an absolute POSIX path", () => {
    expect(toFileUri("/home/dev/project/src/main.rs")).toBe(
      "file:///home/dev/project/src/main.rs",
    );
  });

  it("percent-encodes characters that change URI structure", () => {
    expect(toFileUri("/home/dev/a b.rs")).toBe("file:///home/dev/a%20b.rs");
    expect(toFileUri("/home/dev/a#b?.rs")).toBe("file:///home/dev/a%23b%3F.rs");
    expect(toFileUri("/home/dev/100%.rs")).toBe("file:///home/dev/100%25.rs");
    expect(toFileUri("/home/dev/ünï.rs")).toBe(
      "file:///home/dev/%C3%BCn%C3%AF.rs",
    );
  });

  it("keeps pchar characters servers emit verbatim", () => {
    expect(toFileUri("/home/dev/a:b+c@d.rs")).toBe(
      "file:///home/dev/a:b+c@d.rs",
    );
  });

  it("normalizes backslashes and Windows drive paths", () => {
    expect(toFileUri("C:\\Users\\dev\\a.ts")).toBe("file:///C:/Users/dev/a.ts");
    expect(toFileUri("relative/a.ts")).toBe("file:///relative/a.ts");
  });
});

describe("normalizeAbsolutePath", () => {
  it("collapses redundant segments and trailing slashes", () => {
    expect(normalizeAbsolutePath("/a//b/./c/")).toBe("/a/b/c");
    expect(normalizeAbsolutePath("/a/b/../c")).toBe("/a/c");
    expect(normalizeAbsolutePath("/")).toBe("/");
    expect(normalizeAbsolutePath("C:\\a\\..\\b")).toBe("C:/b");
  });
});

describe("isAbsolutePath", () => {
  it("accepts POSIX and drive roots only", () => {
    expect(isAbsolutePath("/srv/repo")).toBe(true);
    expect(isAbsolutePath("C:/Users/dev")).toBe(true);
    expect(isAbsolutePath("src/main.rs")).toBe(false);
    expect(isAbsolutePath("")).toBe(false);
  });
});

describe("isPathInside", () => {
  it("accepts the same path and true descendants", () => {
    expect(isPathInside("/srv/repo", "/srv/repo")).toBe(true);
    expect(isPathInside("/srv/repo", "/srv/repo/src/main.rs")).toBe(true);
    expect(isPathInside("/srv/repo/", "/srv/repo/src/main.rs")).toBe(true);
  });

  it("does not accept name prefixes or parents", () => {
    expect(isPathInside("/srv/repo", "/srv/repository/x.rs")).toBe(false);
    expect(isPathInside("/srv/repo/project", "/srv/repo/other/x.rs")).toBe(
      false,
    );
    expect(isPathInside("/srv/repo/src", "/srv/repo")).toBe(false);
  });

  it("treats the filesystem root as containing everything absolute", () => {
    expect(isPathInside("/", "/srv/repo")).toBe(true);
  });
});

describe("joinAbsolutePath", () => {
  it("joins workspace-relative documents onto the reported root", () => {
    expect(joinAbsolutePath("/srv/root", "src/main.rs")).toBe(
      "/srv/root/src/main.rs",
    );
    expect(joinAbsolutePath("/srv/root/", "/src/main.rs")).toBe(
      "/srv/root/src/main.rs",
    );
    expect(joinAbsolutePath("C:/root", "src\\main.rs")).toBe(
      "C:/root/src/main.rs",
    );
  });

  it("normalizes traversal out of the resulting path", () => {
    expect(joinAbsolutePath("/srv/root", "../outside.rs")).toBe(
      "/srv/outside.rs",
    );
  });
});
