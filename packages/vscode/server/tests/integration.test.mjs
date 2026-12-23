import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ZipFile } from "yazl";

const launcher = fileURLToPath(new URL("../server.mjs", import.meta.url));
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (name === "NODE_PATH" || name.startsWith("VSCODE_")) delete env[name];
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-vscode-runtime-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const args = [
    "--user-data-dir",
    join(root, "data"),
    "--extensions-dir",
    join(root, "extensions"),
  ];
  const guard = join(root, "guard.mjs");
  await writeFile(
    guard,
    `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  const result = next(specifier, context);
  if (result.url.includes('/mnt/nas/projects/vscode/')) throw new Error('external checkout resolution: ' + result.url);
  return result;
} });\n`,
  );
  const nodeArgs = ["--import", guard, launcher];
  return {
    root,
    args,
    nodeArgs,
    async cli(flags) {
      return promisify(execFile)(
        process.execPath,
        [...nodeArgs, ...flags, ...args],
        { cwd: tmpdir(), env, timeout: 30000, maxBuffer: 65536 },
      );
    },
  };
}

test("real local runtime installs VSIX and reports inventory without Hermes", {
  timeout: 90000,
}, async (t) => {
  const files = await fixture(t);
  const empty = await files.cli(["--list-extensions", "--show-versions"]);
  assert.equal(empty.stdout.trim(), "");
  const archive = join(files.root, "smoke.vsix");
  const zip = new ZipFile();
  zip.addBuffer(
    Buffer.from(
      JSON.stringify({
        name: "local-runtime-smoke",
        publisher: "ttyx-test",
        version: "0.0.1",
        displayName: "Local runtime smoke",
        description: "Local extension installation fixture",
        engines: { vscode: "^1.151.0" },
      }),
    ),
    "extension/package.json",
  );
  zip.addBuffer(
    Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Language="en-US" Id="local-runtime-smoke" Version="0.0.1" Publisher="ttyx-test"/><DisplayName>Local runtime smoke</DisplayName><Description xml:space="preserve">Local fixture</Description></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
<Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>`),
    "extension.vsixmanifest",
  );
  zip.addBuffer(
    Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>`),
    "[Content_Types].xml",
  );
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(archive));
  const installed = await files.cli([
    "--install-extension",
    archive,
    "--force",
  ]);
  assert.match(installed.stdout, /successfully installed/i);
  const inventory = await files.cli(["--list-extensions", "--show-versions"]);
  assert.match(inventory.stdout, /^ttyx-test\.local-runtime-smoke@0\.0\.1$/m);
});

test("real local runtime becomes healthy and disposes on SIGTERM", {
  timeout: 45000,
}, async (t) => {
  const files = await fixture(t);
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const child = spawn(
    process.execPath,
    [...files.nodeArgs, "--bind-addr", `127.0.0.1:${port}`, ...files.args],
    {
      cwd: tmpdir(),
      env,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  child.stdout.on("data", (data) => {
    output += data.toString();
  });
  child.stderr.on("data", (data) => {
    output += data.toString();
  });
  const ended = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await ended;
    if (process.platform !== "win32") {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  });
  const deadline = Date.now() + 30000;
  let healthy = false;
  while (
    Date.now() < deadline &&
    child.exitCode === null &&
    child.signalCode === null
  ) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
        signal: AbortSignal.timeout(500),
      });
      if (response.status === 200) {
        assert.equal(await response.text(), "ok\n");
        healthy = true;
        break;
      }
      await response.arrayBuffer();
    } catch {}
    await delay(50);
  }
  assert.ok(healthy, output);
  child.kill("SIGTERM");
  const [code, signal] = await Promise.race([
    ended,
    delay(10000).then(() => {
      throw new Error("launcher did not stop");
    }),
  ]);
  assert.equal(code, 0, output);
  assert.equal(signal, null);
  await assert.rejects(
    fetch(`http://127.0.0.1:${port}/healthz`, {
      signal: AbortSignal.timeout(500),
    }),
  );
});
