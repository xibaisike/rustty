import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { open } from "yauzl";
import { launch, parseArguments } from "../../server/server.mjs";
import { writeFacadePackage } from "../facade-package.js";

const run = promisify(execFile);
const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
const facadeDirectory = fileURLToPath(
  new URL("../../extensions/ttyx-language-facade/", import.meta.url),
);
const packageManifest = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8"),
);
const facadeManifest = JSON.parse(
  await readFile(join(facadeDirectory, "package.json"), "utf8"),
);

class FakeProcess {
  output = "";
  errors = "";
  exitCode = undefined;
  env = {};
  stdout = {
    write: (text) => {
      this.output += text;
    },
  };
  stderr = {
    write: (text) => {
      this.errors += text;
    },
  };
}

function readArchive(path) {
  return new Promise((resolve, reject) => {
    open(path, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error);
      const entries = new Map();
      zip.on("error", reject);
      zip.on("entry", (entry) => {
        if (entry.fileName.endsWith("/")) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return reject(streamError);
          const chunks = [];
          stream.on("data", (chunk) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            entries.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.on("end", () => resolve(entries));
      zip.readEntry();
    });
  });
}

async function dataDirectory(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-facade-package-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return join(root, "data");
}

test("the facade archive is a valid extension package matching the facade manifest", async (t) => {
  const data = await dataDirectory(t);
  const built = await writeFacadePackage(data);
  assert.equal(built.id, `${facadeManifest.publisher}.${facadeManifest.name}`);
  assert.equal(built.version, facadeManifest.version);
  assert.equal(
    built.path,
    join(
      data,
      "ttyx-facade",
      `ttyx-language-facade-${facadeManifest.version}.vsix`,
    ),
  );

  const entries = await readArchive(built.path);
  assert.ok(entries.has("[Content_Types].xml"), "content types entry");
  assert.ok(entries.has("extension.vsixmanifest"), "vsix manifest entry");

  // The manifest the installer reads is byte-for-byte the facade manifest.
  const packaged = JSON.parse(
    entries.get("extension/package.json").toString("utf8"),
  );
  assert.deepEqual(packaged, facadeManifest);

  // The manifest and the bundled entry ship under extension/, and nothing else
  // does: the TypeScript sources and the tests stay in the workspace.
  const expected = ["extension/out/extension.js", "extension/package.json"];
  assert.deepEqual(
    [...entries.keys()].filter((name) => name.startsWith("extension/")).sort(),
    expected,
  );
  for (const name of expected) {
    assert.deepEqual(
      entries.get(name),
      await readFile(join(facadeDirectory, name.slice("extension/".length))),
      name,
    );
  }

  const manifest = entries.get("extension.vsixmanifest").toString("utf8");
  assert.match(manifest, /<PackageManifest Version="2\.0\.0"/);
  assert.match(
    manifest,
    new RegExp(
      `Id="${facadeManifest.name}" Version="${facadeManifest.version}" Publisher="${facadeManifest.publisher}"`,
    ),
  );
  assert.match(
    manifest,
    /<InstallationTarget Id="Microsoft\.VisualStudio\.Code" \/>/,
  );
  assert.match(
    manifest,
    /<Asset Type="Microsoft\.VisualStudio\.Code\.Manifest" Path="extension\/package\.json"/,
  );
  assert.match(
    manifest,
    new RegExp(
      `Property Id="Microsoft\\.VisualStudio\\.Code\\.Engine" Value="${facadeManifest.engines.vscode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`,
    ),
  );
});

test("the packaged facade version equals the package version", async (t) => {
  const data = await dataDirectory(t);
  const built = await writeFacadePackage(data);
  assert.equal(built.version, packageManifest.version);
  assert.ok(
    built.path.endsWith(`-${packageManifest.version}.vsix`),
    built.path,
  );
});

test("the facade mode writes the archive and never loads the runtime", async (t) => {
  const data = await dataDirectory(t);
  const host = new FakeProcess();
  const result = await launch(["--write-facade", "--user-data-dir", data], {
    process: host,
    loadRuntime: () => assert.fail("facade mode must not load the runtime"),
  });
  assert.equal(result.mode, "facade");
  assert.deepEqual(result.facade, {
    id: `${facadeManifest.publisher}.${facadeManifest.name}`,
    version: facadeManifest.version,
    path: join(
      await realpath(data),
      "ttyx-facade",
      `ttyx-language-facade-${facadeManifest.version}.vsix`,
    ),
  });
  // Exactly one JSON line, so the Rust caller can parse stdout unambiguously.
  assert.equal(host.output, `${JSON.stringify(result.facade)}\n`);
  assert.equal(host.errors, "");
  const entries = await readArchive(result.facade.path);
  assert.ok(entries.has("extension/package.json"));
  // Rebuilding over an existing archive is idempotent.
  const again = await launch(["--write-facade", "--user-data-dir", data], {
    process: new FakeProcess(),
    loadRuntime: () => assert.fail("facade mode must not load the runtime"),
  });
  assert.equal(again.facade.path, result.facade.path);
  assert.deepEqual(await readdir(join(await realpath(data), "ttyx-facade")), [
    `ttyx-language-facade-${facadeManifest.version}.vsix`,
  ]);
});

test("the packaged layout writes the facade archive beside the launcher", async (t) => {
  // The artifact keeps the launcher at the package root, with the writer under
  // `scripts` and the facade sources under `extensions`. The layout sits one
  // level below the workspace, so a launcher that looks for the writer outside
  // its own package finds nothing.
  const scratch = await mkdtemp(join(packageRoot, "packaged-layout-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const root = join(scratch, "package");
  await mkdir(join(root, "scripts"), { recursive: true });
  await mkdir(join(root, "extensions", "ttyx-language-facade", "out"), {
    recursive: true,
  });
  await writeFile(join(root, "package.json"), '{"type":"module"}\n');
  await copyFile(
    join(packageRoot, "scripts", "facade-package.js"),
    join(root, "scripts", "facade-package.js"),
  );
  for (const name of ["package.json", "out/extension.js"]) {
    await copyFile(
      join(facadeDirectory, name),
      join(root, "extensions", "ttyx-language-facade", name),
    );
  }
  await copyFile(
    join(packageRoot, "server", "server.mjs"),
    join(root, "server.mjs"),
  );
  const { stdout } = await run(process.execPath, [
    join(root, "server.mjs"),
    "--write-facade",
    "--user-data-dir",
    join(root, "data"),
  ]);
  const built = JSON.parse(stdout);
  assert.equal(built.id, `${facadeManifest.publisher}.${facadeManifest.name}`);
  assert.equal(built.version, facadeManifest.version);
  const entries = await readArchive(built.path);
  assert.ok(entries.has("extension/package.json"));
  assert.ok(entries.has("extension/out/extension.js"));
});

test("the facade mode is exclusive with every other launcher mode", () => {
  assert.deepEqual(parseArguments(["--write-facade"]), {
    mode: "facade",
    options: { "write-facade": true },
  });
  assert.equal(
    parseArguments(["--write-facade", "--user-data-dir", "/tmp/data"]).mode,
    "facade",
  );
  for (const argv of [
    ["--write-facade", "--bind-addr", "127.0.0.1:0"],
    ["--write-facade", "--lsp-bind-addr", "127.0.0.1:0"],
    ["--write-facade", "--install-extension", "/tmp/one.vsix"],
    ["--write-facade", "--list-extensions"],
    ["--write-facade", "--force"],
    ["--write-facade", "--show-versions"],
  ]) {
    assert.throws(() => parseArguments(argv), /cannot be combined with/);
  }
});
