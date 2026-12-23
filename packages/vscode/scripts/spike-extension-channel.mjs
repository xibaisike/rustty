#!/usr/bin/env node
/**
 * Spike: install and remove an extension over the runtime's management
 * connection, on the `extensions` channel, against the real runtime. This is
 * the path the marketplace's install and removal routes are designed on, so
 * the script records what it observes instead of asserting a fixed outcome.
 *
 *   node scripts/spike-extension-channel.mjs
 *   node scripts/spike-extension-channel.mjs --large redhat.java
 *
 * It is not part of `npm test`: it starts the real runtime, and `--large`
 * downloads an archive from the registry.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { ChannelClient, serialize } from "@ttyx/vscode-protocol";
import { ZipFile } from "yazl";

import { handshake, openWire } from "../server/relay/connect.js";
import { authorityOf } from "../server/relay/uri.js";

const launcher = fileURLToPath(new URL("../server/server.mjs", import.meta.url));
const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (name === "NODE_PATH" || name.startsWith("VSCODE_")) delete env[name];
}

const CALL_TIMEOUT_MS = 120000;
/** A probe that is expected to hang rather than answer gets a short leash. */
const PROBE_TIMEOUT_MS = 15000;
const BASE_ID = "ttyx-spike.base";
const DEPENDENT_ID = "ttyx-spike.dependent";

function fileUri(path) {
  return { $mid: 1, scheme: "file", authority: "", path, query: "", fragment: "" };
}

function remoteUri(authority, path) {
  return {
    $mid: 1,
    scheme: "vscode-remote",
    authority,
    path,
    query: "",
    fragment: "",
  };
}

async function writeVsix(path, manifest) {
  const zip = new ZipFile();
  zip.addBuffer(
    Buffer.from(JSON.stringify(manifest)),
    "extension/package.json",
  );
  zip.addBuffer(
    Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
<Metadata><Identity Language="en-US" Id="${manifest.name}" Version="${manifest.version}" Publisher="${manifest.publisher}"/><DisplayName>${manifest.displayName}</DisplayName><Description xml:space="preserve">Spike fixture</Description></Metadata>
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
  await pipeline(zip.outputStream, createWriteStream(path));
}

async function reservePort() {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

async function startLauncher(root) {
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
  const port = await reservePort();
  const child = spawn(
    process.execPath,
    [
      "--import",
      guard,
      launcher,
      "--bind-addr",
      `127.0.0.1:${port}`,
      "--user-data-dir",
      join(root, "data"),
      "--extensions-dir",
      join(root, "extensions"),
      "--disable-telemetry",
      "--disable-update-check",
    ],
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
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
    await Promise.race([ended, delay(10000)]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await ended;
    }
    if (process.platform !== "win32") {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  };
  const deadline = Date.now() + 60000;
  let healthy = false;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
        signal: AbortSignal.timeout(500),
      });
      if (response.status === 200) {
        healthy = true;
        break;
      }
      await response.arrayBuffer();
    } catch {}
    await delay(50);
  }
  if (!healthy) {
    await stop();
    throw new Error(`the runtime never became healthy:\n${output}`);
  }
  return { port, pid: child.pid, output: () => output, stop };
}

/** One management connection per operation, as a launcher route would open. */
async function withManagement(port, run) {
  const authority = authorityOf("127.0.0.1", port);
  const management = await openWire({
    host: "127.0.0.1",
    port,
    label: "management",
    timeoutMs: 15000,
  });
  try {
    const answer = await handshake(management.wire, 1, undefined, 15000);
    if (answer?.type !== "ok")
      throw new Error(
        `the runtime refused the management connection: ${JSON.stringify(answer)}`,
      );
    const channel = new ChannelClient(management.wire, "management");
    management.wire.send(
      serialize({ clientId: "renderer", remoteAuthority: authority }),
    );
    await channel.initialized;
    return await run(channel, authority);
  } finally {
    management.wire.dispose();
  }
}

async function scannedIds(port) {
  return withManagement(port, async (channel) => {
    await channel.call(
      "remoteExtensionsScanner",
      "whenExtensionsReady",
      undefined,
      CALL_TIMEOUT_MS,
    );
    const scanned = await channel.call(
      "remoteExtensionsScanner",
      "scanExtensions",
      ["en", undefined, undefined, undefined, undefined],
      CALL_TIMEOUT_MS,
    );
    const extensions = Array.isArray(scanned) ? scanned : [];
    return extensions
      .map((extension) => extension?.identifier?.id ?? extension?.identifier?.value)
      .filter((id) => typeof id === "string")
      .sort();
  });
}

const failure = (error) => ({
  ok: false,
  message: String(error?.message ?? error).slice(0, 500),
});

async function main() {
  const largeIndex = process.argv.indexOf("--large");
  const largeId = largeIndex === -1 ? null : (process.argv[largeIndex + 1] ?? "redhat.java");
  const root = await mkdtemp(join(tmpdir(), "ttyx-spike-channel-"));
  const findings = { install: {}, uninstall: {}, scan: {}, large: null };
  let server;
  try {
    const baseArchive = join(root, "base.vsix");
    const dependentArchive = join(root, "dependent.vsix");
    await writeVsix(baseArchive, {
      name: "base",
      publisher: "ttyx-spike",
      version: "0.0.1",
      displayName: "Spike base",
      engines: { vscode: "^1.151.0" },
    });
    await writeVsix(dependentArchive, {
      name: "dependent",
      publisher: "ttyx-spike",
      version: "0.0.1",
      displayName: "Spike dependent",
      engines: { vscode: "^1.151.0" },
      extensionDependencies: [BASE_ID],
    });

    server = await startLauncher(root);
    const { port, pid } = server;
    const before = await scannedIds(port);

    // A file: URI is what a local downloader would hand the runtime — record
    // what the channel's transformer makes of it before the real install.
    findings.install.fileUri = await withManagement(port, async (channel) => {
      try {
        await channel.call(
          "extensions",
          "getManifest",
          [fileUri(baseArchive), undefined],
          PROBE_TIMEOUT_MS,
        );
        return { ok: true };
      } catch (error) {
        return failure(error);
      }
    });

    // The remote scheme is the one the transformer maps onto the server's disk.
    const installed = await withManagement(port, async (channel, authority) => {
      const started = Date.now();
      const local = await channel.call(
        "extensions",
        "install",
        [remoteUri(authority, baseArchive), {}],
        CALL_TIMEOUT_MS,
      );
      return {
        ms: Date.now() - started,
        id: local?.identifier?.id ?? null,
        version: local?.version ?? local?.manifest?.version ?? null,
      };
    });
    findings.install.remoteUri = { ok: true, ...installed };

    // The scan must be fresh on a connection opened after the install resolved.
    const afterInstall = await scannedIds(port);
    findings.scan.freshAfterInstall = afterInstall.includes(BASE_ID);
    findings.scan.before = before;
    findings.scan.afterInstall = afterInstall;
    findings.scan.pidUnchanged = server.pid === pid;

    await withManagement(port, async (channel, authority) => {
      await channel.call(
        "extensions",
        "install",
        [remoteUri(authority, dependentArchive), {}],
        CALL_TIMEOUT_MS,
      );
    });

    // `uninstall` takes the installed extension itself, not a bare identifier:
    // the service reads `identifier`, `manifest` and `isApplicationScoped`.
    const uninstall = (id) =>
      withManagement(port, async (channel) => {
        try {
          const installed = await channel.call(
            "extensions",
            "getInstalled",
            [1, undefined, undefined, undefined],
            CALL_TIMEOUT_MS,
          );
          const target = (Array.isArray(installed) ? installed : []).find(
            (extension) => extension?.identifier?.id === id,
          );
          if (!target) return { ok: false, message: `${id} is not installed` };
          await channel.call("extensions", "uninstall", [target, {}], CALL_TIMEOUT_MS);
          return { ok: true };
        } catch (error) {
          return failure(error);
        }
      });

    findings.uninstall.dependentRefusal = await withManagement(port, async (channel) => {
      const installed = await channel.call(
        "extensions",
        "getInstalled",
        [1, undefined, undefined, undefined],
        CALL_TIMEOUT_MS,
      );
      const target = (Array.isArray(installed) ? installed : []).find(
        (extension) => extension?.identifier?.id === BASE_ID,
      );
      if (!target) return { refused: false, message: `${BASE_ID} is not installed` };
      try {
        await channel.call("extensions", "uninstall", [target, {}], CALL_TIMEOUT_MS);
        return { refused: false };
      } catch (error) {
        return { refused: true, message: String(error?.message ?? error).slice(0, 300) };
      }
    });

    findings.uninstall.dependent = await uninstall(DEPENDENT_ID);
    findings.uninstall.base = await uninstall(BASE_ID);
    const afterRemoval = await scannedIds(port);
    findings.scan.afterRemoval = afterRemoval;
    findings.scan.removedFromScan =
      !afterRemoval.includes(BASE_ID) && !afterRemoval.includes(DEPENDENT_ID);

    if (largeId) {
      const [namespace, name] = largeId.split(".");
      const detail = await (
        await fetch(`https://open-vsx.org/api/${namespace}/${name}/latest`)
      ).json();
      const archive = join(root, "large.vsix");
      const download = await fetch(detail.files.download);
      await pipeline(download.body, createWriteStream(archive));
      const { size } = await stat(archive);
      const measured = await withManagement(port, async (channel, authority) => {
        const started = Date.now();
        const local = await channel.call(
          "extensions",
          "install",
          [remoteUri(authority, archive), {}],
          CALL_TIMEOUT_MS * 4,
        );
        return {
          ms: Date.now() - started,
          id: local?.identifier?.id ?? null,
          version: local?.version ?? null,
        };
      });
      const scannedAfterLarge = await scannedIds(port);
      findings.large = {
        requested: largeId,
        bytes: size,
        ...measured,
        inScan: scannedAfterLarge.includes(`${namespace}.${name}`),
      };
    }

    const coreWorks =
      findings.install.remoteUri.ok === true &&
      findings.scan.freshAfterInstall === true &&
      findings.scan.pidUnchanged === true &&
      findings.uninstall.dependentRefusal.refused === true &&
      findings.scan.removedFromScan === true;
    findings.coreWorks = coreWorks;
    process.stdout.write(`${JSON.stringify(findings, null, 2)}\n`);
    if (!coreWorks) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(
      `spike failed: ${String(error?.stack ?? error)}\n${server?.output() ?? ""}\n`,
    );
    process.exitCode = 1;
  } finally {
    await server?.stop();
    await rm(root, { recursive: true, force: true });
  }
}

await main();
