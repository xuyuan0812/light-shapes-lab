import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const read = (filename) => readFile(path.join(root, filename), "utf8");
const [
  html,
  css,
  physics,
  application,
  assistantCss,
  assistantCore,
  assistant,
] = await Promise.all([
  read("index.html"),
  read("styles.css"),
  read("optics.js"),
  read("app.js"),
  read("assistant.css"),
  read("assistant-core.js"),
  read("assistant.js"),
]);
const escapeScript = (source) => source.replaceAll("</script", "<\\/script");
const bundled = html
  .replace(
    /<link\s+rel="stylesheet"\s+href="styles\.css"\s*\/?>/,
    () => `<style>\n${css}\n</style>`,
  )
  .replace(
    '<script src="optics.js"></script>',
    () => `<script>\n${escapeScript(physics)}\n</script>`,
  )
  .replace(
    '<script src="app.js"></script>',
    () => `<script>\n${escapeScript(application)}\n</script>`,
  )
  .replace(
    /<link\s+rel="stylesheet"\s+href="assistant\.css"\s*\/?>/,
    () => `<style>\n${assistantCss}\n</style>`,
  )
  .replace(
    '<script src="assistant-core.js"></script>',
    () => `<script>\n${escapeScript(assistantCore)}\n</script>`,
  )
  .replace(
    '<script src="assistant.js"></script>',
    () => `<script>\n${escapeScript(assistant)}\n</script>`,
  );
if (
  /<(?:link|script)\b[^>]*(?:href|src)="(?:styles\.css|optics\.js|app\.js|assistant\.css|assistant-core\.js|assistant\.js)"/.test(
    bundled,
  )
) {
  throw new Error("Single-file build contains an unresolved runtime asset.");
}
if (
  ![
    css,
    assistantCss,
    ...[physics, application, assistantCore, assistant].map(escapeScript),
  ].every((source) => bundled.includes(source))
) {
  throw new Error("Single-file build is missing an embedded source file.");
}
await mkdir(path.join(root, "dist"), { recursive: true });
await writeFile(path.join(root, "dist", "index.html"), bundled, "utf8");
console.log(
  `Built dist/index.html (${Buffer.byteLength(bundled)} bytes), all runtime code embedded.`,
);
