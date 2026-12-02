const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const src = path.resolve(__dirname, "../src");

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => {
      const file = path.join(dir, entry.name);
      return entry.isDirectory() ? files(file) : [file];
    }).filter(file => /\.tsx?$/.test(file));
}

function imports(file) {
  return ts.preProcessFile(fs.readFileSync(file, "utf8"), true)
    .importedFiles.map(entry => entry.fileName);
}

test("domain layer does not depend on outer layers", () => {
  const domain = path.join(src, "domain");
  for (const file of files(domain)) {
    for (const dependency of imports(file)) {
      const target = path.resolve(path.dirname(file), dependency);
      assert.ok(
        dependency.startsWith(".") &&
        target.startsWith(domain + path.sep),
        `${file} has forbidden dependency: ${dependency}`
      );
    }
  }
});

test("application audio delegates native services to infrastructure", () => {
  for (const file of files(path.join(src, "application/audio"))) {
    for (const dependency of imports(file)) {
      assert.ok(
        !/^(expo-audio|react-native|@react-native-async-storage|@supabase)(\/|$)/.test(dependency)
        && !dependency.includes("/presentation/"),
        `${file} has forbidden dependency: ${dependency}`
      );
    }
  }
});
