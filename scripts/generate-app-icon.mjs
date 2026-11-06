import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const iconsDir = path.join(root, "src-tauri", "icons");
const masterSvg = fs.readFileSync(path.join(iconsDir, "app-icon.svg"), "utf8");
const fullBleedSvg = masterSvg.replace(
  'viewBox="0 0 1024 1024"',
  'viewBox="100 100 824 824"',
);

const appRequire = createRequire(
  path.join(root, "packages", "app", "package.json"),
);
const { chromium } = appRequire("@playwright/test");

async function renderPng(browser, svg, size, outputPath) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  const data = Buffer.from(svg).toString("base64");
  await page.setContent(
    `<style>html,body{margin:0;width:${size}px;height:${size}px;background:transparent;overflow:hidden}img{display:block;width:${size}px;height:${size}px}</style><img src="data:image/svg+xml;base64,${data}">`,
  );
  await page.locator("img").evaluate((img) => img.decode());
  await page.screenshot({ path: outputPath, omitBackground: true });
  await page.close();
}

function writeIco(entries, outputPath) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(16 * entries.length);
  let offset = header.length + directory.length;

  entries.forEach(({ size, data }, index) => {
    const entry = index * 16;
    directory[entry] = size >= 256 ? 0 : size;
    directory[entry + 1] = size >= 256 ? 0 : size;
    directory[entry + 2] = 0;
    directory[entry + 3] = 0;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(data.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });

  fs.writeFileSync(
    outputPath,
    Buffer.concat([header, directory, ...entries.map((entry) => entry.data)]),
  );
}

const iconsetNames = {
  "icon_16x16.png": 16,
  "icon_16x16@2x.png": 32,
  "icon_32x32.png": 32,
  "icon_32x32@2x.png": 64,
  "icon_128x128.png": 128,
  "icon_128x128@2x.png": 256,
  "icon_256x256.png": 256,
  "icon_256x256@2x.png": 512,
  "icon_512x512.png": 512,
  "icon_512x512@2x.png": 1024,
};

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttyx-icon-"));

try {
  const browser = await chromium.launch();
  try {
    const padded = new Map();
    for (const size of new Set(Object.values(iconsetNames))) {
      const output = path.join(tmpDir, `padded-${size}.png`);
      await renderPng(browser, masterSvg, size, output);
      padded.set(size, fs.readFileSync(output));
    }

    const full = new Map();
    for (const size of new Set([...icoSizes, 32, 128, 256, 1024])) {
      const output = path.join(tmpDir, `full-${size}.png`);
      await renderPng(browser, fullBleedSvg, size, output);
      full.set(size, fs.readFileSync(output));
    }

    fs.writeFileSync(path.join(iconsDir, "icon.png"), full.get(1024));
    fs.writeFileSync(path.join(iconsDir, "32x32.png"), full.get(32));
    fs.writeFileSync(path.join(iconsDir, "128x128.png"), full.get(128));
    fs.writeFileSync(path.join(iconsDir, "128x128@2x.png"), full.get(256));

    const iconsetDir = path.join(tmpDir, "AppIcon.iconset");
    fs.mkdirSync(iconsetDir);
    for (const [name, size] of Object.entries(iconsetNames)) {
      fs.writeFileSync(path.join(iconsetDir, name), padded.get(size));
    }

    if (process.platform === "darwin") {
      execFileSync("/usr/bin/iconutil", [
        "-c",
        "icns",
        iconsetDir,
        "-o",
        path.join(iconsDir, "icon.icns"),
      ]);
    } else {
      console.warn("iconutil is macOS-only; skipped icon.icns");
    }

    writeIco(
      icoSizes.map((size) => ({ size, data: full.get(size) })),
      path.join(iconsDir, "icon.ico"),
    );

    for (const name of [
      "icon.png",
      "32x32.png",
      "128x128.png",
      "128x128@2x.png",
      "icon.icns",
      "icon.ico",
    ]) {
      const { size } = fs.statSync(path.join(iconsDir, name));
      console.log(`${name.padEnd(14)} ${String(size).padStart(8)} bytes`);
    }
  } finally {
    await browser.close();
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
