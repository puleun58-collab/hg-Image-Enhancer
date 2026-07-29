import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const client = path.join(root, "dist", "client");
const workerPath = path.join(root, "dist", "server", "index.js");
const { default: worker } = await import(pathToFileURL(workerPath));

const assets = {
  async fetch(request) {
    const url = new URL(request.url);
    const relativePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    try {
      const body = await readFile(path.join(client, relativePath));
      const contentType = relativePath.endsWith(".html")
        ? "text/html; charset=utf-8"
        : "application/octet-stream";
      return new Response(body, { headers: { "content-type": contentType } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  },
};

await access(path.join(client, "index.html"));
await access(workerPath);

const rootResponse = await worker.fetch(
  new Request("https://example.test/", { headers: { accept: "text/html" } }),
  { ASSETS: assets },
);
assert.equal(rootResponse.status, 200);
assert.match(rootResponse.headers.get("content-type") ?? "", /^text\/html/);
assert.match(await rootResponse.text(), /id="root"/);

const fallbackResponse = await worker.fetch(
  new Request("https://example.test/settings", { headers: { accept: "text/html" } }),
  { ASSETS: assets },
);
assert.equal(fallbackResponse.status, 200);
assert.match(await fallbackResponse.text(), /id="root"/);

const missingAssetResponse = await worker.fetch(
  new Request("https://example.test/missing.js", { headers: { accept: "*/*" } }),
  { ASSETS: assets },
);
assert.equal(missingAssetResponse.status, 404);

console.log(JSON.stringify({
  status: "passed",
  checks: ["root document", "SPA fallback", "missing asset 404"],
}, null, 2));
