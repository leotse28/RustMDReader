import { s as styles_default, b as stateRenderer_v3_unified_default, a as stateDiagram_default, S as StateDB } from "./chunk-G27WJ6UU-o4EZZk1s.js";
import { _ as __name } from "./mermaid.core-DPJNDuYW.js";
import "./chunk-XXDRQBXY-DXjxBLOy.js";
import "./chunk-POPQ4Y6H-BZg1ADB1.js";
import "./chunk-F27PBJKO-D2vRUnpt.js";


var diagram = {
  parser: stateDiagram_default,
  get db() {
    return new StateDB(2);
  },
  renderer: stateRenderer_v3_unified_default,
  styles: styles_default,
  init: /* @__PURE__ */ __name((cnf) => {
    if (!cnf.state) {
      cnf.state = {};
    }
    cnf.state.arrowMarkerAbsolute = cnf.arrowMarkerAbsolute;
  }, "init")
};
export {
  diagram
};
//# sourceMappingURL=stateDiagram-v2-4QOOHH4V-Bfu-6oWa.js.map
