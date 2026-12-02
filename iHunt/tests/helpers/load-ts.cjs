const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const Module = require("node:module");

function loadTs(file, mocks = {}) {
  const filename = path.resolve(__dirname, "../..", file);
  const source = fs.readFileSync(filename, "utf8");

  const code = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      inlineSourceMap: true,
      inlineSources: true,
    },
  }).outputText;

  const mod = new Module(filename, module);
  mod.filename = filename;

  mod.require = (name) => {
    if (!Object.hasOwn(mocks, name))
      throw new Error(`Unexpected import: ${name}`);
    return mocks[name];
  };

  mod._compile(code, filename);
  return mod.exports;
}

module.exports = { loadTs };
