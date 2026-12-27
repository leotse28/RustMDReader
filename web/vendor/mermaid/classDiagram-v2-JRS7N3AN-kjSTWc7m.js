import { s as styles_default, c as classRenderer_v3_unified_default, a as classDiagram_default, C as ClassDB } from "./chunk-LCL6LL3I-BwDCnkVd.js";
import { _ as __name } from "./mermaid.core-DPJNDuYW.js";
import "./chunk-5VM5RSS4-BvRPH4ph.js";
import "./chunk-XXDRQBXY-DXjxBLOy.js";
import "./chunk-POPQ4Y6H-BZg1ADB1.js";
import "./chunk-F27PBJKO-D2vRUnpt.js";


var diagram = {
  parser: classDiagram_default,
  get db() {
    return new ClassDB();
  },
  renderer: classRenderer_v3_unified_default,
  styles: styles_default,
  init: /* @__PURE__ */ __name((cnf) => {
    if (!cnf.class) {
      cnf.class = {};
    }
    cnf.class.arrowMarkerAbsolute = cnf.arrowMarkerAbsolute;
  }, "init")
};
export {
  diagram
};
//# sourceMappingURL=classDiagram-v2-JRS7N3AN-kjSTWc7m.js.map
