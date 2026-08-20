/**
 * openapi-typescript@7 uses the TypeScript 5 JS compiler AST API (`ts.factory`),
 * while this project compiles with TypeScript 7 (`tsgo`). Binding TS 5 as a
 * scoped dependency of `openapi-typescript` keeps the workspace on TS 7 with
 * zero peer-dependency conflicts.
 */
function readPackage(pkg) {
  if (pkg.name === "openapi-typescript" && pkg.peerDependencies?.typescript) {
    delete pkg.peerDependencies.typescript;
    pkg.dependencies = {
      ...pkg.dependencies,
      typescript: "^5.9.3",
    };
  }
  return pkg;
}

module.exports = {
  hooks: {
    readPackage,
  },
};
