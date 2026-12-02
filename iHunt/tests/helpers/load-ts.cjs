const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function loadTs(file, mocks = {}) {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../..", file), "utf8"
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", code)((name) => {
    if (!Object.hasOwn(mocks, name))
      throw new Error(`Unexpected import: ${name}`);
    return mocks[name];
  }, mod, mod.exports);
  return mod.exports;
}

module.exports = { loadTs };
