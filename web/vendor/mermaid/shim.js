// Stand-in for the two helpers the vendored mermaid chunks imported from the
// host app bundle (main-D8SaEltJ.js): __vitePreload and getDefaultExportFromCjs.
// __vitePreload's dependency preloading is an optimisation only, so calling the
// module factory directly is equivalent. Export names match the original
// minified aliases (`_` and `aI`) so the chunk import statements stay intact.
export function _(baseModule) {
  return baseModule();
}
export function aI(x) {
  return x && x.__esModule && Object.prototype.hasOwnProperty.call(x, "default") ? x["default"] : x;
}
