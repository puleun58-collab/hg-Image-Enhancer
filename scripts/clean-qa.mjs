import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targets = [
  path.join(root, "artifacts", "generated"),
  path.join(root, "artifacts", "tmp"),
];

for (const target of targets) {
  await rm(target, { recursive: true, force: true });
  console.log(`removed ${path.relative(root, target).split(path.sep).join("/")}`);
}
