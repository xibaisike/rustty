import type { ChangeEntry } from "../../utils/gitApi";

export interface ChangeTreeDirectory {
  type: "directory";
  name: string;
  path: string;
  children: ChangeTreeNode[];
}

export interface ChangeTreeFile {
  type: "file";
  name: string;
  path: string;
  change: ChangeEntry;
}

export type ChangeTreeNode = ChangeTreeDirectory | ChangeTreeFile;

export function changesAsList(entries: readonly ChangeEntry[]): ChangeEntry[] {
  return [...entries].sort((left, right) =>
    left.path.localeCompare(right.path),
  );
}

export function changesAsTree(
  entries: readonly ChangeEntry[],
): ChangeTreeNode[] {
  const root: ChangeTreeDirectory = {
    type: "directory",
    name: "",
    path: "",
    children: [],
  };
  for (const change of changesAsList(entries)) {
    const segments = change.path.split("/");
    let directory = root;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const name = segments[index];
      const path = segments.slice(0, index + 1).join("/");
      let child = directory.children.find(
        (node): node is ChangeTreeDirectory =>
          node.type === "directory" && node.name === name,
      );
      if (!child) {
        child = { type: "directory", name, path, children: [] };
        directory.children.push(child);
      }
      directory = child;
    }
    directory.children.push({
      type: "file",
      name: segments.at(-1) ?? change.path,
      path: change.path,
      change,
    });
  }
  const sort = (nodes: ChangeTreeNode[]): void => {
    nodes.sort(
      (left, right) =>
        (left.type === "directory" ? 0 : 1) -
          (right.type === "directory" ? 0 : 1) ||
        left.name.localeCompare(right.name),
    );
    for (const node of nodes)
      if (node.type === "directory") sort(node.children);
  };
  sort(root.children);
  return root.children;
}
