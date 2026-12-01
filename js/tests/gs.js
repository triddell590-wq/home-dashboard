// Loads apps-script/<name>.gs files, in order, into ONE vm context, the way Apps Script shares a global
// scope. Returns an evaluator, so tests can reach top-level const as well as functions.
import vm from "node:vm";
import fs from "node:fs";

export function loadGs(names, globals = {}) {
  const ctx = vm.createContext({ ...globals });
  for (const name of names) {
    const file = new URL(`../../apps-script/${name}.gs`, import.meta.url);
    vm.runInContext(fs.readFileSync(file, "utf8"), ctx, { filename: `${name}.gs` });
  }
  return (expr) => vm.runInContext(expr, ctx);
}
