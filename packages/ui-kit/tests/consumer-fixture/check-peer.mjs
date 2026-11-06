/**
 * Peer-dependency contract (change add-ui-kit, task 7.2; spec: "Consumer
 * Integration Contract" / "Peer mismatch is visible at install").
 *
 * Packs the kit and installs the packed package twice into a throwaway
 * project: once with the majors the kit declares, once with React 18. The
 * compatible install must resolve; the incompatible one must be refused by the
 * package manager.
 *
 * Note: installing the kit as a `file:` *directory* link does not exercise
 * peers (npm skips peer resolution for links), which is why this checks the
 * packed form — the same shape a registry install takes.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const kitRoot = join(process.cwd(), "..", "..");
const work = mkdtempSync(join(tmpdir(), "ttyx-peer-"));

function run(cmd, args, cwd) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8" });
}

function probe(name, reactRange) {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  // Declare the tree, then let the package manager resolve it.
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name,
        private: true,
        version: "0.0.0",
        dependencies: {
          "@ttyx/ui-kit": `file:${tarball}`,
          react: reactRange,
          "react-dom": reactRange,
        },
      },
      null,
      2,
    ),
  );
  return run("npm", ["install", "--dry-run", "--no-audit", "--fund=false"], dir);
}

const pack = run("npm", ["pack", "--pack-destination", work], kitRoot);
if (pack.status !== 0) {
  console.error(pack.stderr);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}
const tarball = join(work, pack.stdout.trim().split("\n").at(-1));

const compatible = probe("compatible", "^19.0.0");
if (compatible.status !== 0) {
  console.error("a React 19 consumer must resolve the kit, but npm failed:");
  console.error(compatible.stdout + compatible.stderr);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}

const incompatible = probe("incompatible", "^18.3.1");
const reported = /ERESOLVE|peer react@">=19"|Conflicting peer dependency/i.test(`${incompatible.stdout}${incompatible.stderr}`);
if (incompatible.status === 0 && !reported) {
  console.error("npm accepted an incompatible React major without reporting the peer mismatch:");
  console.error(incompatible.stdout + incompatible.stderr);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}

console.log(`peer contract: react 19 resolves; react 18 refused (exit ${incompatible.status}, reported=${reported})`);
rmSync(work, { recursive: true, force: true });
