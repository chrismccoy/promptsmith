import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const jsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../public/js",
);

export function loadModule(name) {
  return import(pathToFileURL(path.join(jsDir, `${name}.js`)).href);
}

export function loadModuleWithDocument(name) {
  if (!globalThis.document) {
    globalThis.document = {
      createElement: () => ({}),
      createElementNS: () => ({}),
      getElementById: () => null,
    };
  }
  return loadModule(name);
}
