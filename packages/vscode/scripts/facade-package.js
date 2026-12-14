import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fileURLToPath(
  new URL("../extensions/ttyx-language-facade/", import.meta.url),
);
const DIRECTORY = "ttyx-facade";
const NAME = "ttyx-language-facade";
// The facade's own tests live beside its source and never ship in the archive.
const EXCLUDED = new Set(["tests"]);

const CONTENT_TYPES = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
</Types>
`;

function escapeXml(text) {
  return String(text).replace(/[&<>"]/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      default:
        return "&quot;";
    }
  });
}

function vsixManifest(manifest) {
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${escapeXml(manifest.name)}" Version="${escapeXml(manifest.version)}" Publisher="${escapeXml(manifest.publisher)}" />
    <DisplayName>${escapeXml(manifest.displayName)}</DisplayName>
    <Description xml:space="preserve">${escapeXml(manifest.description)}</Description>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${escapeXml(manifest.engines?.vscode)}" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
`;
}

async function collect(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!prefix && EXCLUDED.has(entry.name)) continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await collect(join(directory, entry.name), path)));
    } else if (entry.isFile()) {
      files.push({ path, source: join(directory, entry.name) });
    }
  }
  return files;
}

/**
 * Write the facade extension as a versioned VSIX beneath the user data
 * directory and describe it for the caller: the extension id the inventory
 * reports, the version this build carries, and the archive path.
 */
export async function writeFacadePackage(userDataDir) {
  const manifest = JSON.parse(
    await readFile(join(SOURCE, "package.json"), "utf8"),
  );
  for (const field of ["name", "publisher", "version"]) {
    if (typeof manifest[field] !== "string" || manifest[field] === "")
      throw new Error(`the facade manifest has no ${field}`);
  }
  const directory = join(userDataDir, DIRECTORY);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const target = join(directory, `${NAME}-${manifest.version}.vsix`);
  const entries = [
    { path: "[Content_Types].xml", contents: Buffer.from(CONTENT_TYPES) },
    {
      path: "extension.vsixmanifest",
      contents: Buffer.from(vsixManifest(manifest)),
    },
  ];
  for (const file of await collect(SOURCE)) {
    entries.push({
      path: `extension/${file.path}`,
      contents: await readFile(file.source),
    });
  }
  const { ZipFile } = await import("yazl");
  await new Promise((resolve, reject) => {
    const archive = new ZipFile();
    archive.on("error", reject);
    const output = createWriteStream(target, { mode: 0o600 });
    output.on("error", reject);
    output.on("finish", resolve);
    archive.outputStream.pipe(output);
    for (const entry of entries) archive.addBuffer(entry.contents, entry.path);
    archive.end();
  });
  return {
    id: `${manifest.publisher}.${manifest.name}`,
    version: manifest.version,
    path: target,
  };
}
