/* ==========================================================
   MD Reader — application controller
   ========================================================== */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const api = () => window.pywebview && window.pywebview.api;
  const isSelfTest = () => /[#&?]selftest=1/.test(location.hash + location.search);

  const state = {
    doc: null,            // 当前激活标签的文档 { path, name, dir, content }
    folder: null,         // { folder, name, items }
    cfg: {},
    zoom: 1,
    tabs: [],             // [{ id, doc, scroll }]
    activeTabId: null,
    nextTabId: 1,
    editMode: false,
    trackSession: null,   // 追踪编辑会话 { tabId, blockEl, start, end, original }
    find: { visible: false, replaceVisible: false, q: "", matches: [], idx: -1 },
    undo: [],             // 撤消栈 [{ path, content, label, at }]，最多 UNDO_MAX 步
    newWindowMode: false, // --new-window 拖出实例：不恢复/不保存会话（与主窗口共用配置文件）
  };
  const UNDO_MAX = 10;
  let WELCOME_HTML = "";

  // 命令注册表：id → { label, def, run }。键位可经快捷键设置对话框覆盖
  // （cfg.shortcuts 仅存覆盖项），菜单/工具栏提示由 refreshShortcutHints() 同步。
  // 必须先于 __MDR__ 导出声明（导出对象引用 COMMANDS）。
  const COMMANDS = [
    { id: "file.open",       label: "打开文件",        def: "Ctrl+O",         run: () => openFile() },
    { id: "file.openFolder", label: "打开文件夹",      def: "Ctrl+Shift+O",   run: () => openFolder() },
    { id: "file.new",        label: "新建文件",        def: "Ctrl+N",         run: () => newFile() },
    { id: "file.save",       label: "保存",            def: "Ctrl+S",         run: () => saveActive() },
    { id: "file.saveAs",     label: "另存为",          def: "Ctrl+Shift+S",   run: () => saveActiveAs() },
    { id: "file.closeTab",   label: "关闭标签页",      def: "Ctrl+W",         run: () => { if (state.activeTabId != null) closeTab(state.activeTabId); } },
    { id: "edit.toggleEdit", label: "编辑 / 预览切换", def: "Ctrl+E",         run: () => toggleEditor() },
    { id: "edit.undo",       label: "撤消",            def: "Ctrl+Z",         run: () => { if (state.trackSession) { performTrackUndo(); return; } performUndo(); } },
    { id: "edit.track",      label: "追踪编辑",        def: "Ctrl+Shift+E",   run: () => toggleTracking() },
    { id: "edit.revise",     label: "修订模式",        def: "Ctrl+Shift+R",   run: () => toggleRevising() },
    { id: "edit.find",       label: "查找",            def: "Ctrl+F",         run: () => openFind(state.find.replaceVisible) },
    { id: "edit.replace",    label: "替换",            def: "Ctrl+H",         run: () => openReplace() },
    { id: "edit.insertImage", label: "插入图片",       def: "",               run: () => insertImageMain() },
    { id: "edit.embedImages", label: "嵌入图片",       def: "",               run: () => embedImages() },
    { id: "edit.extractImages", label: "提取图片",     def: "",               run: () => extractImages() },
    { id: "edit.repairImages", label: "修复图片路径",   def: "",               run: () => repairImagesManual() },
    { id: "view.sidebar",    label: "切换侧栏",        def: "Ctrl+B",         run: () => toggleSidebar() },
    { id: "view.toc",        label: "文档目录",        def: "Ctrl+T",         run: () => { toggleSidebar(true); switchTab("toc"); } },
    { id: "view.theme",      label: "切换主题",        def: "Ctrl+D",         run: () => toggleTheme() },
    { id: "view.markup",     label: "显示标记",        def: "Ctrl+Shift+M",   run: () => toggleMarkup() },
    { id: "view.zoomIn",     label: "放大",            def: "Ctrl+=",         run: () => setZoom(state.zoom + 0.1) },
    { id: "view.zoomOut",    label: "缩小",            def: "Ctrl+-",         run: () => setZoom(state.zoom - 0.1) },
    { id: "view.zoomReset",  label: "重置缩放",        def: "Ctrl+0",         run: () => setZoom(1) },
    { id: "view.lineNumbers", label: "显示行号",       def: "",               run: () => toggleLineNumbers() },
    { id: "view.nextTab",    label: "下一个标签页",    def: "Ctrl+Tab",       run: () => cycleTab(1) },
    { id: "view.prevTab",    label: "上一个标签页",    def: "Ctrl+Shift+Tab", run: () => cycleTab(-1) },
    { id: "view.reload",     label: "重新加载",        def: "F5",             run: () => reloadDoc() },
    { id: "file.print",      label: "打印 / 导出 PDF", def: "Ctrl+P",         run: () => doPrint() },
    { id: "file.exportDocx", label: "导出 DOCX",       def: "",               run: () => doExportDocx() },
  ];

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  function toast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1900);
  }

  /* ---------------- confirm dialog ---------------- */
  function confirmDialog(title, msg, okLabel) {
    return new Promise((resolve) => {
      const modal = $("confirmModal");
      if (!modal) { resolve(window.confirm(msg || title || "")); return; }
      $("confirmTitle").textContent = title || "确认";
      $("confirmMsg").textContent = msg || "";
      $("confirmOk").textContent = okLabel || "确定";
      modal.hidden = false;
      const done = (v) => {
        modal.hidden = true;
        $("confirmOk").onclick = null;
        $("confirmCancel").onclick = null;
        resolve(v);
      };
      $("confirmOk").onclick = () => done(true);
      $("confirmCancel").onclick = () => done(false);
    });
  }

  /* ---------------- config ---------------- */
  async function loadConfig() {
    if (!api()) return {};
    try { state.cfg = (await api().get_config()) || {}; } catch (e) { state.cfg = {}; }
    return state.cfg;
  }
  function saveConfig(patch) {
    Object.assign(state.cfg, patch);
    if (api()) { try { api().set_config(patch); } catch (e) {} }
  }

  /* ---------------- theme / zoom ---------------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    state.cfg.theme = theme;
  }
  function toggleTheme() {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    saveConfig({ theme: next });
    if (MDRender.rerenderMermaid) {
      MDRender.rerenderMermaid($("content"));
      applyMermaidZoom($("content"));
    }
    toast(next === "dark" ? "深色模式" : "浅色模式");
  }

  function applyZoom() {
    const base = Number(state.cfg.fontSize || 16);
    const size = Math.round(base * state.zoom);
    const root = document.documentElement.style;
    root.setProperty("--content-size", size + "px");
    root.setProperty("--content-lh", String(state.cfg.lineHeight || 1.75));
    root.setProperty("--content-max", (state.cfg.maxWidth || 1280) + "px");
    const label = $("zoomLabel");
    if (label) {
      label.textContent = Math.round(state.zoom * 100) + "%";
      label.title = "点击恢复 100%";
    }
    refreshSegmentHeights(); // 分段模式：未加载段占位高度随字号缩放校准
    positionRevMargin(); // 字号/宽度变化影响锚点块位置
  }
  function setZoom(z) {
    state.zoom = Math.min(2.5, Math.max(0.6, z));
    applyZoom();
  }

  /* ---------------- rendering ---------------- */
  // 兼容入口：selftest / 外部钩子调用。语义 = 在标签页中打开。
  // 文档内容统一规范化为 LF：渲染/编辑/修订 diff 管线均按 \n 切行，
  // CRLF 文档的行尾 \r 会污染块提取与锚点比对（保存时随之落盘为 LF）。
  // 同时剥离文件末尾的 ```mdr-rev 嵌入数据块（修订/批注），装入 doc._rev。
  const MDR_REV_FENCE_RE = /(?:^|\n)```mdr-rev[ \t]*\n([\s\S]*?)\n```[ \t]*\n?$/;
  // 嵌入媒体块（图片原图）：文末单行 HTML 注释，载入剥离进 doc._media，
  // 保存时追加。注释形式对旧版/第三方不可见，避免巨量 base64 被当代码块渲染。
  const MDR_MEDIA_RE = /(?:^|\n)<!--\s*mdr-media:\s*([\s\S]*?)\s*-->\s*$/;
  function normalizeDoc(doc) {
    if (doc && typeof doc.content === "string") {
      let c = doc.content.replace(/\r\n?/g, "\n");
      const prevRev = doc._rev;
      const prevMedia = doc._media;
      doc._rev = null;
      doc._media = null;
      for (let pass = 0; pass < 2; pass++) {
        const m = c.match(MDR_REV_FENCE_RE);
        if (m) {
          try {
            const data = JSON.parse(m[1]);
            if (data && typeof data === "object" && (Array.isArray(data.revisions) || Array.isArray(data.comments))) {
              doc._rev = {
                revisions: Array.isArray(data.revisions) ? data.revisions : [],
                comments: Array.isArray(data.comments) ? data.comments : []
              };
              c = c.slice(0, m.index);
            }
          } catch (e) { doc._rev = null; }
        }
        const mm = c.match(MDR_MEDIA_RE);
        if (mm) {
          try {
            const data = JSON.parse(mm[1]);
            if (data && Array.isArray(data.items)) {
              const map = {};
              for (const it of data.items) {
                if (it && typeof it.id === "string" && typeof it.mime === "string" && typeof it.data === "string") {
                  map[it.id] = { mime: it.mime, data: it.data };
                }
              }
              doc._media = map;
              c = c.slice(0, mm.index);
            }
          } catch (e) { doc._media = null; }
        }
      }
      // 幂等：内容里已无对应块时保留上次解析结果（同一对象重复 normalize 不清空）
      if (!doc._rev && prevRev) doc._rev = prevRev;
      if (!doc._media && prevMedia) doc._media = prevMedia;
      doc.content = c;
    }
    return doc;
  }

  // 保存统一出口：tab.rev 有数据时在文末追加 ```mdr-rev 嵌入块，无数据保持干净；
  // doc._media 有数据时先追加 <!-- mdr-media: {...} -->（rev 块保持在最后）。
  function serializeDoc(tab) {
    const hasData = tab.rev && ((tab.rev.revisions && tab.rev.revisions.length) || (tab.rev.comments && tab.rev.comments.length));
    const media = tab.doc && tab.doc._media;
    const mediaIds = media ? Object.keys(media) : [];
    const base = String(tab.doc.content || "").replace(/\n*$/, "\n");
    let out = base;
    if (mediaIds.length) {
      const items = mediaIds.map((id) => ({ id, mime: media[id].mime, data: media[id].data }));
      // 与正文间留一空行：剥离时只吃掉块前的一个换行，正文末尾换行保持不变（往返幂等）
      out += "\n<!-- mdr-media: " + JSON.stringify({ version: 1, items }) + " -->\n";
    }
    if (!hasData) return out;
    return out + "```mdr-rev\n" + JSON.stringify({ version: 1, revisions: tab.rev.revisions, comments: tab.rev.comments }) + "\n```\n";
  }

  function renderDoc(doc) { openInTab(doc); }

  function renderDocIntoPage(doc, opts) {
    state.doc = doc;
    $("docTitle").textContent = doc.name || "未命名";
    $("docTitle").title = doc.path || "";

    const revTab = state.tabs.find((t) => t.doc === doc);
    // 大文档（>300KB）：分段滑动窗口渲染（段索引 + 视口 ±2 屏常驻，内存有界）
    const isLarge = (doc.content || "").length > 300000;
    if (isLarge) { segmentedRender(doc, opts); return; }
    segState = null;
    const html = MDRender.parse(doc.content || "", { revMap: buildRevMap(revTab) });
    const content = $("content");
    if (lazyMathIO) { lazyMathIO.disconnect(); lazyMathIO = null; }
    content.className = "markdown-body";
    if (state.cfg.lineNumbers === true) content.classList.add("linenum");
    content.innerHTML = html;
    setupLazyMath(content);
    decorateLineNumbers(content);

    resolveImages(content, doc.dir);
    // 图片异步加载会改变布局 → 重算批注栏卡片位置（capture 捕获所有 img load）
    if (!content.dataset.loadBound) {
      content.dataset.loadBound = "1";
      content.addEventListener("load", () => positionRevMargin(), true);
    }
    buildToc(content);
    updateMeta(doc);
    if (MDRender.enhanceMermaid) MDRender.enhanceMermaid(content);
    bindMermaidControls(content);
    applyMermaidZoom(content);
    // 查找栏打开时，正文变化后自动重查（替换/切标签/重载）
    if (state.find.visible && state.find.q && $("findInput").value) {
      doFind($("findInput").value.trim());
    }

    $("reader").scrollTop = opts && opts.resetScroll === false ? (opts.scroll || 0) : 0;
    updateProgress();
    makeCodeCopyable(content);
    bindContentLinks(content);
    bindImageLightbox(content);
    applyRevHosts();
    renderRevMargin();
  }

  /* ---------------- 大文档分段滑动窗口 ---------------- */
  // >300KB 文档按段（~128KB/1500 行）渲染：段容器常驻（未加载段为等高占位），
  // 只保留视口上下各 2 屏的段内容，其余段清空 → 内存有界。查找/打印/导出前
  // 全量展开，完成后恢复窗口。LaTeX 不降级：段在视口外即预加载，公式由
  // IntersectionObserver（rootMargin 2000px）在进入可见区前渲染完成。
  const SEG_EST_LINE = 28;   // 未测量段的行高估算（px/行，随实测校准）
  const SEG_CACHE_MAX = 24;  // 段 HTML LRU 上限
  const SEG_WINDOW = 2;      // 视口上下各保留的屏数
  let segState = null;

  function segmentedRender(doc, opts) {
    const content = $("content");
    const reader = $("reader");
    const idx = MDRender.buildSegments(doc.content || "");
    const revTab = state.tabs.find((t) => t.doc === doc);
    const st = {
      doc, idx, revMap: buildRevMap(revTab), zoom: state.zoom,
      wrappers: [], loaded: new Set(), heights: new Array(idx.segments.length).fill(0),
      cache: new Map(), avgLine: SEG_EST_LINE, timer: null,
    };
    segState = st;
    if (lazyMathIO) { lazyMathIO.disconnect(); lazyMathIO = null; }
    const frag = document.createDocumentFragment();
    for (let i = 0; i < idx.segments.length; i++) {
      const w = document.createElement("div");
      w.className = "seg seg-ph";
      w.dataset.seg = i;
      st.heights[i] = Math.max(24, Math.round(idx.segments[i].lines * SEG_EST_LINE));
      w.style.height = st.heights[i] + "px";
      frag.appendChild(w);
      st.wrappers.push(w);
    }
    content.className = "markdown-body doc-large doc-segmented";
    if (state.cfg.lineNumbers === true) content.classList.add("linenum");
    content.innerHTML = "";
    content.appendChild(frag);
    if (!content.dataset.loadBound) {
      content.dataset.loadBound = "1";
      content.addEventListener("load", () => positionRevMargin(), true);
    }
    reader.scrollTop = opts && opts.resetScroll === false ? (opts.scroll || 0) : 0;
    updateSegmentWindow(true);
    buildTocFromIndex(idx.headings);
    updateMeta(doc);
    if (state.find.visible && state.find.q && $("findInput").value) {
      doFind($("findInput").value.trim());
    }
    updateProgress();
    applyRevHosts();
    renderRevMargin();
  }

  function segmentSrc(st, i) {
    const seg = st.idx.segments[i];
    return st.idx.lines.slice(seg.startLine, seg.endLine + 1).join("\n");
  }

  function loadSegment(i) {
    const st = segState;
    if (!st || st.loaded.has(i)) return;
    const seg = st.idx.segments[i];
    const w = st.wrappers[i];
    if (!w) return;
    let html = st.cache.get(i);
    if (html == null) {
      html = MDRender.parse(segmentSrc(st, i), {
        refs: st.idx.refs, lineOffset: seg.startLine, lazyMath: true, revMap: st.revMap,
      });
      st.cache.set(i, html);
      if (st.cache.size > SEG_CACHE_MAX) st.cache.delete(st.cache.keys().next().value);
    }
    // 段在视口上方时，高度由估算变实测会顶动下方内容 → 补偿 scrollTop
    const reader = $("reader");
    const rect = w.getBoundingClientRect();
    const above = rect.bottom <= reader.getBoundingClientRect().top;
    const hBefore = st.heights[i];
    w.classList.remove("seg-ph");
    w.style.height = "";
    w.innerHTML = html;
    decorateLineNumbers(w); // 行号随段加载装饰（幂等）
    st.loaded.add(i);
    const hAfter = w.offsetHeight;
    st.heights[i] = hAfter;
    if (above && hAfter !== hBefore) reader.scrollTop += hAfter - hBefore;
    // 段内交互绑定（与整篇渲染同一套）
    resolveImages(w, st.doc.dir);
    if (MDRender.enhanceMermaid) MDRender.enhanceMermaid(w);
    bindMermaidControls(w);
    applyMermaidZoom(w);
    makeCodeCopyable(w);
    bindContentLinks(w);
    bindImageLightbox(w);
    setupLazyMath(w);
    applyRevHosts();
  }

  function evictSegment(i) {
    const st = segState;
    if (!st || !st.loaded.has(i)) return;
    const w = st.wrappers[i];
    const h = w.offsetHeight;
    if (h > 0) {
      st.heights[i] = h;
      const seg = st.idx.segments[i];
      if (seg.lines > 0) st.avgLine = st.avgLine * 0.85 + (h / seg.lines) * 0.15;
    }
    w.innerHTML = "";
    w.classList.add("seg-ph");
    w.style.height = st.heights[i] + "px";
    st.loaded.delete(i);
  }

  function updateSegmentWindow(force) {
    const st = segState;
    if (!st || st.hold) return; // 全量展开（打印/导出）期间禁止卸载
    const reader = $("reader");
    const top = reader.scrollTop, vh = reader.clientHeight || 800;
    const lo = top - vh * SEG_WINDOW, hi = top + vh * (1 + SEG_WINDOW);
    let y = 0, a = -1, b = -1;
    for (let i = 0; i < st.wrappers.length; i++) {
      const h = st.heights[i] || 1;
      if (y + h > lo && y < hi) { if (a < 0) a = i; b = i; }
      y += h;
      if (y >= hi && a >= 0) break;
    }
    if (a < 0) { a = 0; b = 0; }
    for (let i = a; i <= b; i++) if (!st.loaded.has(i)) loadSegment(i);
    for (const i of Array.from(st.loaded)) {
      if (i < a - 1 || i > b + 1) evictSegment(i);
    }
  }

  // 滚动停稳 120ms 后更新窗口（快速滚动期间只显示占位，不追着加载）
  function scheduleSegmentWindow() {
    const st = segState;
    if (!st) return;
    clearTimeout(st.timer);
    st.timer = setTimeout(() => { st.timer = null; updateSegmentWindow(false); }, 120);
  }

  function segmentForLine(line) {
    const st = segState;
    if (!st) return -1;
    const segs = st.idx.segments;
    let lo = 0, hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (line < segs[mid].startLine) hi = mid - 1;
      else if (line > segs[mid].endLine) lo = mid + 1;
      else return mid;
    }
    return Math.max(0, Math.min(segs.length - 1, lo));
  }

  // 标题文本去内联标记（TOC 用）
  function tocText(s) {
    return String(s)
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/_([^_]+)_/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/==([^=]+)==/g, "$1")
      .replace(/\$([^$]+)\$/g, "$1")
      .replace(/<[^>]+>/g, "")
      .trim();
  }

  function buildTocFromIndex(headings) {
    const list = $("tocList");
    if (!headings.length) {
      list.innerHTML = '<div class="empty-hint">本文档暂无标题</div>';
      return;
    }
    list.innerHTML = "";
    headings.forEach((h) => {
      const item = document.createElement("div");
      item.className = "toc-item";
      item.dataset.level = h.level;
      item.dataset.line = h.line;
      item.textContent = tocText(h.text);
      item.title = item.textContent;
      item.addEventListener("click", () => {
        jumpToLine(h.line);
        document.querySelectorAll(".toc-item.active").forEach((x) => x.classList.remove("active"));
        item.classList.add("active");
      });
      list.appendChild(item);
    });
  }

  // 打印/导出前全量展开（分段模式下 DOM 需完整）。hold 保持到调用方操作完成，
  // 由调用方在 finally 里 hold=false + updateSegmentWindow(true) 恢复窗口。
  async function loadAllSegments() {
    const st = segState;
    if (!st) return;
    st.hold = true; // 展开期间及导出/打印期间禁止窗口更新卸载
    const n = st.wrappers.length;
    for (let i = 0; i < n; i++) {
      if (!st.loaded.has(i)) loadSegment(i);
      if (i % 16 === 0) {
        toast(`正在展开全文… ${Math.round((i / n) * 100)}%`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    renderAllPendingMath();
  }

  // 字号缩放后未加载段的占位高度按比例校准（已加载段由浏览器重排）
  function refreshSegmentHeights() {
    const st = segState;
    if (!st) return;
    const ratio = state.zoom / (st.zoom || 1);
    if (!isFinite(ratio) || ratio <= 0 || ratio === 1) return;
    st.zoom = state.zoom;
    for (let i = 0; i < st.wrappers.length; i++) {
      if (st.loaded.has(i)) continue;
      st.heights[i] = Math.max(24, Math.round(st.heights[i] * ratio));
      st.wrappers[i].style.height = st.heights[i] + "px";
    }
  }

  /* ---------------- 大文档懒渲染公式 ---------------- */
  // 占位元素（.math-pending，data-tex 携带源码）进入视口前 2000px 时渲染；
  // 查找/打印/导出前统一全量渲染，保证与屏幕一致。
  let lazyMathIO = null;
  function renderPendingMath(el) {
    if (!el || !el.classList || !el.classList.contains("math-pending")) return;
    const tex = el.getAttribute("data-tex") || "";
    const display = el.classList.contains("math-block");
    el.innerHTML = MDRender.renderMathInner(tex, display);
    el.removeAttribute("data-tex");
    el.classList.remove("math-pending");
  }
  function setupLazyMath(root) {
    const pending = root.querySelectorAll(".math-pending");
    if (!pending.length) return;
    if (typeof IntersectionObserver === "undefined") {
      pending.forEach(renderPendingMath);
      return;
    }
    // 复用同一个观察器：分段渲染按段增量调用，不能断开其他段的待渲染公式
    if (!lazyMathIO) {
      lazyMathIO = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          lazyMathIO.unobserve(e.target);
          renderPendingMath(e.target);
        }
      }, { root: $("reader"), rootMargin: "2000px 0px" });
    }
    pending.forEach((el) => lazyMathIO.observe(el));
  }
  function renderAllPendingMath() {
    const pending = $("content").querySelectorAll(".math-pending");
    pending.forEach(renderPendingMath);
  }

  /* ---------------- tabs ---------------- */
  function currentTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function isDirty(tab) {
    return !!(tab && tab.doc && tab.doc.content !== tab.savedContent);
  }

  function openInTab(doc) {
      doc = normalizeDoc(doc);
      if (doc && doc.path) {
      const existing = state.tabs.find((t) => t.doc && t.doc.path === doc.path);
      if (existing) { activateTab(existing.id, doc); return; }
    }
    const tab = { id: state.nextTabId++, doc, scroll: 0, savedContent: doc ? doc.content : "", confirmClose: false };
    state.tabs.push(tab);
    activateTab(tab.id);
    saveSessionDebounced();
  }

  function activateTab(id, newDoc) {
    if (state.trackSession) closeTrackSession(true); // 会话随其标签提交（按 tabId 定位）
    const old = currentTab();
    if (old && old.id !== id) old.scroll = $("reader").scrollTop;
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
      if (newDoc) tab.doc = newDoc; // openInTab 已 normalize；重复 normalize 会清空 _media/_rev
      state.activeTabId = id;
    state.doc = tab.doc;
    if (tab.doc) {
      renderDocIntoPage(tab.doc, { resetScroll: false, scroll: tab.scroll });
      updateProgress();
      repairMissingImages(tab.doc); // 移动过的文档：自动找回缺失图片（每文档一次）
      loadTabRev(tab).then(() => {
        // 仅当确有修订/批注数据时才重渲染（大文档二次渲染代价高；无数据时
        // 首渲染已完整，重渲染纯属浪费）
        if (state.activeTabId === id && tab.doc && tab.rev &&
            (tab.rev.revisions.length || tab.rev.comments.length)) {
          renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
        }
      });
    }
    if (state.editMode) syncEditorFromTab();
    renderTabs();
    markActiveTree();
    saveSessionDebounced();
  }

  function closeTab(id) {
    if (state.trackSession && state.trackSession.tabId === id) closeTrackSession(false);
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    flushTabRev(tab);
    if (isDirty(tab) && !tab.confirmClose) {
      tab.confirmClose = true;
      renderTabs();
      toast("有未保存的修改，再点一次关闭将放弃修改");
      setTimeout(() => { tab.confirmClose = false; renderTabs(); }, 3000);
      return;
    }
    const i = state.tabs.findIndex((t) => t.id === id);
    state.tabs.splice(i, 1);
    if (state.activeTabId === id) {
      const next = state.tabs[Math.min(i, state.tabs.length - 1)];
      if (next) {
        activateTab(next.id);
      } else {
        state.activeTabId = null;
        state.doc = null;
        showWelcome();
        exitEditMode();
      }
    }
    renderTabs();
    markActiveTree();
    saveSessionDebounced();
  }

  function cycleTab(dir) {
    if (state.tabs.length < 2) return;
    const i = state.tabs.findIndex((t) => t.id === state.activeTabId);
    const j = (i + dir + state.tabs.length) % state.tabs.length;
    activateTab(state.tabs[j].id);
  }

  function renderTabs() {
    const bar = $("tabbar"), box = $("tabs");
    if (!bar || !box) return;
    if (!state.tabs.length) { bar.hidden = true; box.innerHTML = ""; return; }
    bar.hidden = false;
    box.innerHTML = "";
    state.tabs.forEach((t) => {
      const el = document.createElement("div");
      el.className = "tab" + (t.id === state.activeTabId ? " active" : "");
      el.title = (t.doc && t.doc.path) || "";
      el.dataset.tabId = t.id;
      el.draggable = true; // 拖拽排序（bindTabDnD 委托处理）
      const label = document.createElement("span");
      label.className = "tab-label";
      label.textContent = (isDirty(t) ? "● " : "") + ((t.doc && t.doc.name) || "无标题");
      const x = document.createElement("button");
      x.className = "tab-close";
      x.textContent = "×";
      x.title = "关闭 (Ctrl+W)";
      x.setAttribute("aria-label", "关闭标签页");
      x.addEventListener("click", (e) => { e.stopPropagation(); closeTab(t.id); });
      el.addEventListener("click", () => activateTab(t.id));
      el.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } });
      el.appendChild(label);
      el.appendChild(x);
      box.appendChild(el);
    });
  }

  // 标签页拖拽排序：HTML5 DnD 事件委托到 #tabs 容器（renderTabs 重建元素无需重绑）。
  // dragover 按鼠标相对目标中点位置决定插入到前/后，指示线用 box-shadow 呈现；
  // 落下时先 splice 取出再按目标新下标插回，最后持久化会话。
  function bindTabDnD() {
    const box = $("tabs");
    if (!box) return;
    let dragId = null;
    let dropTargetId = null;
    let dropAfter = false;
    let dragOutside = false; // 拖拽过程中指针离开过 WebView（dragleave relatedTarget=null）
    let dropReceived = false; // 页内真正收到过 drop 事件（dragend 判定拖出的依据）
    let lastDragPos = null;  // 拖拽过程中最后已知的指针位置（dragend 在窗口外可能报 0,0）
    const clearIndicators = () => box.querySelectorAll(".tab").forEach((el) => el.classList.remove("drag-ind-before", "drag-ind-after"));
    // 文档级 dragover：记录位置；内部标签拖拽期间全局 preventDefault + dropEffect=move。
    // 否则拖过标签栏以外区域（正文/侧栏/工具栏）时浏览器判定"不可放置"，
    // 光标显示禁止符号（圆圈斜杠）——v1.12.2 修复。
    document.addEventListener("dragover", (e) => {
      if (dragId == null) return;
      lastDragPos = { x: e.clientX, y: e.clientY };
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    }, { capture: true });
    // 内部标签拖拽的 drop 一律阻止默认行为（拖出判定统一交给 dragend 处理）
    document.addEventListener("drop", (e) => {
      if (dragId == null) return;
      e.preventDefault();
    }, { capture: true });
    box.addEventListener("dragstart", (e) => {
      const el = e.target.closest(".tab");
      if (!el) return;
      dragId = +el.dataset.tabId;
      dragOutside = false;
      dropReceived = false;
      lastDragPos = { x: e.clientX, y: e.clientY };
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      el.classList.add("dragging");
    });
    box.addEventListener("dragover", (e) => {
      if (dragId == null) return;
      e.preventDefault();
      dragOutside = false; // 指针回到页面内
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      const el = e.target.closest(".tab");
      clearIndicators();
      if (!el || +el.dataset.tabId === dragId) { dropTargetId = null; return; }
      dropTargetId = +el.dataset.tabId;
      dropAfter = e.clientX > el.getBoundingClientRect().left + el.offsetWidth / 2;
      el.classList.add(dropAfter ? "drag-ind-after" : "drag-ind-before");
    });
    box.addEventListener("dragleave", (e) => {
      if (!e.relatedTarget) dragOutside = true; // 离开 WebView（窗口外 / 原生标题栏）
      if (!box.contains(e.target)) clearIndicators();
    });
    box.addEventListener("drop", (e) => {
      dropReceived = true; // 页内落下（无论是否命中标签）都不算拖出
      e.preventDefault();
      if (dragId == null || dropTargetId == null || dropTargetId === dragId) return;
      const from = state.tabs.findIndex((t) => t.id === dragId);
      if (from < 0) return;
      const moved = state.tabs.splice(from, 1)[0];
      const to = state.tabs.findIndex((t) => t.id === dropTargetId);
      if (to < 0) { state.tabs.splice(from, 0, moved); return; } // 目标已消失：放回原位
      state.tabs.splice(dropAfter ? to + 1 : to, 0, moved);
      renderTabs();
      saveSessionDebounced();
    });
    box.addEventListener("dragend", (e) => {
      // 拖出判定（Chrome 式）：在标签栏外释放即拖出——不必拖出整个窗口。
      // 页内标签栏内落下（收到 drop）→ 重排序，不拖出。
      // 注意不能用 dropTargetId 判断：拖拽途中掠过其他标签会把它置上，
      // 之后离开页面不再有 dragover 清除，会误判为页内落下。
      const tornId = dragId;
      dragId = null;
      dropTargetId = null;
      clearIndicators();
      box.querySelectorAll(".tab.dragging").forEach((el) => el.classList.remove("dragging"));
      if (tornId != null && !dropReceived) {
        // 窗口外释放：Chromium 可能报真实越界坐标，也可能报 0,0（用最后已知位置兜底）
        const outsideWindow = dragOutside
          || (e.clientX === 0 && e.clientY === 0)
          || e.clientX < 0 || e.clientY < 0
          || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
        const hasPt = e.clientX !== 0 || e.clientY !== 0;
        const px = hasPt ? e.clientX : (lastDragPos ? lastDragPos.x : -1);
        const py = hasPt ? e.clientY : (lastDragPos ? lastDragPos.y : -1);
        if (outsideWindow || pointOutsideTabbar(px, py, 10)) tearOffTab(tornId);
      }
      dragOutside = false;
      dropReceived = false;
      lastDragPos = null;
    });
    // ---- 指针兜底：原生 DnD 未启动时（WebView2 偶发不触发 dragstart），
    // 用指针捕获跟踪按住拖动，窗口外释放同样判定为拖出。
    // 原生 DnD 启动时浏览器先发 pointercancel，兜底自动让位，不会重复触发。
    let ptrDrag = null; // { id, x, y, moved }
    box.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) { ptrDrag = null; return; }
      // 新的按下使任何陈旧的原生拖拽会话失效（dragend 偶发丢失时 dragId 残留，
      // 迟到的 dragend 可能对旧标签误触发拖出）
      dragId = null;
      dropTargetId = null;
      dragOutside = false;
      dropReceived = false;
      // 关闭按钮不捕获：setPointerCapture 会把后续 click 重定向到捕获元素（标签），
      // X 按钮的 click 监听器将收不到事件 → 关不掉（v1.12.2 修复）
      if (e.target.closest(".tab-close")) { ptrDrag = null; return; }
      const el = e.target.closest(".tab");
      if (!el) { ptrDrag = null; return; }
      ptrDrag = { id: +el.dataset.tabId, x: e.clientX, y: e.clientY, moved: false };
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
    });
    window.addEventListener("pointermove", (e) => {
      if (!ptrDrag || !(e.buttons & 1)) return;
      if (Math.hypot(e.clientX - ptrDrag.x, e.clientY - ptrDrag.y) > 8) ptrDrag.moved = true;
    }, true);
    window.addEventListener("pointerup", (e) => {
      if (!ptrDrag) return;
      const pd = ptrDrag;
      ptrDrag = null;
      if (!pd.moved) return; // 普通点击（切换/关闭标签）
      const outsideWindow = e.clientX < 0 || e.clientY < 0
        || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
      if (outsideWindow || pointOutsideTabbar(e.clientX, e.clientY, 10)) tearOffTab(pd.id);
    }, true);
    window.addEventListener("pointercancel", () => { ptrDrag = null; }, true);
  }

  // 释放点是否在标签栏外（含 margin 容差）：拖出判定用——拖出标签栏即可触发，
  // 不必拖出整个窗口（Chrome 式）。margin 防止贴着标签栏的误操作。
  function pointOutsideTabbar(x, y, margin) {
    const bar = $("tabbar");
    if (!bar) return false;
    const r = bar.getBoundingClientRect();
    return x < r.left - margin || x > r.right + margin
      || y < r.top - margin || y > r.bottom + margin;
  }

  // 标签拖出成独立窗口（Chrome 式）：拖到标签栏外放开 → 新进程窗口只装这个标签。
  // 有未保存修改 / 未保存的新建文档 / 仅剩一个标签时拒绝并提示。
  async function tearOffTab(id) {
    const tab = state.tabs.find((t) => t.id === id);
    if (!tab) return;
    if (!tab.doc || !tab.doc.path) { toast("请先保存文档，再拖出为独立窗口"); return; }
    if (isDirty(tab)) { toast("有未保存的修改，请先保存（Ctrl+S）再拖出"); return; }
    if (state.tabs.length <= 1) { toast("当前只有一个标签页，无需拖出"); return; }
    const A = api();
    if (!A || !A.open_new_window) { toast("当前版本不支持拖出窗口"); return; }
    try {
      const ok = await A.open_new_window(tab.doc.path);
      if (ok) closeTab(id);
      else toast("拖出窗口失败");
    } catch (e) { toast("拖出窗口失败"); }
  }

  function showWelcome() {
    const content = $("content");
    segState = null;
    content.className = "markdown-body";
    content.innerHTML = WELCOME_HTML;
    $("docTitle").textContent = "未打开文档";
    $("docTitle").title = "";
    $("docMeta").textContent = "—";
    $("tocList").innerHTML = '<div class="empty-hint">本文档暂无标题</div>';
    $("readProgress").style.width = "0%";
    bindWelcome();
  }

  /* ---------------- editor & save ---------------- */
  function editorWrap() { return $("editorWrap"); }

  function syncEditorFromTab() {
    const tab = currentTab();
    $("editor").value = (tab && tab.doc && tab.doc.content) || "";
  }

  function enterEditMode() {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("先打开或新建一个文件"); return; }
    if (trackingOn()) exitTracking(true); // 互斥：先提交追踪会话并关闭追踪模式
    state.editMode = true;
    syncEditorFromTab();
    editorWrap().hidden = false;
    $("layout").classList.add("editing"); // 方案 B：预览侧预留等宽空间
    // 恢复上次的分栏宽度（配置持久化，单一来源 = .layout 上的 --split-w）。
    // 必须无条件用 px：CSS 回退值 50% 在编辑窗格（基准 .editor-wrap）与
    // 预览 margin（基准 .layout）两处解析基准不同，会产生死空间；
    // 同时按当前窗口钳制（镜像拖拽时的 [300, 编辑区-160] 约束），
    // 防止宽窗口时代持久化的过大值在窄窗口下把预览挤出屏幕。
    const savedW = parseInt(state.cfg.splitWidth, 10);
    const raw = savedW >= 300 ? savedW : Math.round(editorWrap().clientWidth * 0.5);
    const w = Math.max(300, Math.min(raw, editorWrap().clientWidth - 160));
    $("layout").style.setProperty("--split-w", w + "px");
    $("btnEdit").classList.add("editing");
    updateEditorGutter();
    $("editor").focus();
    syncPreviewToCaret();
    renderTabs();
  }

  function exitEditMode() {
    state.editMode = false;
    // 先清空 textarea 再隐藏：隐藏一个持有全文（数 MB）的 textarea 会触发
    // 浏览器内部排版/绘制清理，3MB 文档实测 ~9s。内容已在 tab.doc 中，
    // 重新进入编辑时 syncEditorFromTab 会恢复。
    const ed = $("editor");
    if (ed && ed.value.length > 200000) ed.value = "";
    if (editorWrap()) editorWrap().hidden = true;
    $("layout").classList.remove("editing");
    const btn = $("btnEdit");
    if (btn) btn.classList.remove("editing");
    const tab = currentTab();
    if (tab && tab.doc) renderDocIntoPage(tab.doc, { resetScroll: false });
  }

  function toggleEditor() {
    if (state.editMode) exitEditMode();
    else enterEditMode();
  }

  async function saveActive() {
    if (state.trackSession) closeTrackSession(true); // Ctrl+S：先提交追踪会话再落盘
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("没有可保存的文档"); return; }
    const A = api();
    if (!A) { toast("Python 后端未就绪"); return; }
    if (!tab.doc.path) return saveActiveAs();
    try {
      const res = await A.save_file(tab.doc.path, serializeDoc(tab));
      tab.doc.path = res.path; tab.doc.name = res.name; tab.doc.dir = res.dir;
      tab.savedContent = tab.doc.content;
      try { A.remove_sidecar(tab.doc.path); } catch (e) {} // 清理旧侧车（无则 no-op）
      $("docTitle").textContent = res.name;
      renderTabs();
      await loadConfig();
      renderRecent();
      toast("已保存 " + res.name);
    } catch (e) {
      toast("保存失败：" + (e && e.message ? e.message : e));
    }
  }

  async function saveActiveAs() {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("没有可保存的文档"); return; }
    const A = api();
    if (!A) { toast("Python 后端未就绪"); return; }
    try {
      const res = await A.save_file_as(serializeDoc(tab), tab.doc.name || "未命名.md");
      if (!res) { toast("已取消另存为"); return; }
      tab.doc.path = res.path; tab.doc.name = res.name; tab.doc.dir = res.dir;
      tab.savedContent = tab.doc.content;
      renderDocIntoPage(tab.doc, { resetScroll: false });
      renderTabs();
      markActiveTree();
      await loadConfig();
      renderRecent();
      toast("已保存到 " + res.path);
    } catch (e) {
      toast("另存为失败：" + (e && e.message ? e.message : e));
    }
  }

  function newFile() {
    openInTab({ path: "", name: "未命名.md", dir: "", content: "" });
    enterEditMode();
  }

  /* ---------------- tracking edit（追踪编辑） ---------------- */
  // 阅读模式下点击任一顶层块（data-src-line 锚点），该块以悬浮层在原位附近
  // 弹出编辑 Markdown 源码；遮罩突出编辑区并拦截滚动；保存 splice 回源文本
  // 后整篇重渲染（锚点自动重算），取消还原。同一时刻至多一个会话。
  function trackingOn() { return $("layout").classList.contains("tracking"); }

  // 悬浮层占比（占窗口宽/高的百分比），cfg.trackLayerPct 持久化，钳制 20–90
  function trackLayerPct() {
    const n = parseInt(state.cfg.trackLayerPct, 10);
    return isNaN(n) ? 45 : Math.min(90, Math.max(20, n));
  }
  // 尺寸与定位：宽高至少占窗口对应维度的 trackLayerPct%，贴块原位并钳制在视口内
  function sizeTrackLayer(blockEl) {
    const rect = blockEl.getBoundingClientRect();
    const layer = $("trackLayer");
    const margin = 16;
    const pct = trackLayerPct();
    const minW = Math.round(window.innerWidth * pct / 100);
    const minH = Math.round(window.innerHeight * pct / 100);
    const width = Math.min(Math.max(rect.width, minW), window.innerWidth - margin * 2);
    const top = Math.min(Math.max(margin, rect.top), Math.max(margin, window.innerHeight - minH - margin));
    layer.style.left = Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin) + "px";
    layer.style.top = top + "px";
    layer.style.width = width + "px";
    layer.style.minHeight = minH + "px";
    layer.style.maxHeight = (window.innerHeight - top - margin) + "px";
    $("trackSizeLabel").textContent = pct + "%";
  }
  function adjustTrackLayerSize(delta) {
    const next = Math.min(90, Math.max(20, trackLayerPct() + delta));
    state.cfg.trackLayerPct = next;
    saveConfig({ trackLayerPct: next });
    if (state.trackSession && state.trackSession.blockEl && state.trackSession.blockEl.isConnected) {
      sizeTrackLayer(state.trackSession.blockEl); // 当前会话即时生效
    } else {
      $("trackSizeLabel").textContent = next + "%";
    }
  }

  // 块内文字大小（px），cfg.trackFontSize 持久化，钳制 11–30；仅作用于编辑层 textarea
  function trackFontSize() {
    const n = parseInt(state.cfg.trackFontSize, 10);
    return isNaN(n) ? 13 : Math.min(30, Math.max(11, n));
  }
  function applyTrackFontSize() {
    const fs = trackFontSize();
    $("trackText").style.fontSize = fs + "px";
    $("trackFontLabel").textContent = fs + "px";
  }
  function adjustTrackFontSize(delta) {
    const next = Math.min(30, Math.max(11, trackFontSize() + delta));
    state.cfg.trackFontSize = next;
    saveConfig({ trackFontSize: next });
    applyTrackFontSize();
  }

  function enterTracking() {
    if (state.editMode) toggleEditor(); // 与双栏编辑互斥：先退编辑模式
    $("layout").classList.add("tracking");
    $("btnTrack").classList.add("active");
  }
  function exitTracking(commitFirst) {
    closeTrackSession(!!commitFirst);
    $("layout").classList.remove("tracking");
    $("btnTrack").classList.remove("active");
  }
  function toggleTracking() {
    if (trackingOn()) exitTracking(false);
    else enterTracking();
  }

  function openTrackSession(blockEl) {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("先打开一个文件"); return; }
    if (state.trackSession) closeTrackSession(true); // 单会话：开新先提交旧
    const start = parseInt(blockEl.getAttribute("data-src-line"), 10);
    if (isNaN(start)) return;
    const contentLines = tab.doc.content.split("\n");
    const starts = Array.from($("content").querySelectorAll("[data-src-line]"))
      .map((el) => parseInt(el.getAttribute("data-src-line"), 10))
      .filter((n) => !isNaN(n))
      .sort((a, b) => a - b);
    const next = starts.find((n) => n > start);
    let end = (next == null ? contentLines.length : next) - 1;
    while (end > start && contentLines[end].trim() === "") end--; // 尾部空行属分隔符
    const original = contentLines.slice(start, end + 1).join("\n");
    // 会话内撤消栈：记录每次改动前的内容（800ms 内连续输入合并），Ctrl+Z 优先撤消会话内编辑
    state.trackSession = { tabId: tab.id, blockEl, start, end, original, undo: [{ content: original, at: Date.now() }], prevValue: original };
    blockEl.classList.add("track-target");
    $("trackLabel").textContent = "编辑块 · L" + (start + 1) + "–L" + (end + 1);
    $("trackSave").textContent = revisingOn() ? "保存修订" : "保存";
    $("trackComment").hidden = !revisingOn();
    const ta = $("trackText");
    // 已有待审修订的块：预填 newSrc（继续编辑），diff 基准仍为 original
    const pendingRev = tab.rev ? tab.rev.revisions.find((r) => r.status === "pending" && r.line === start) : null;
    ta.value = pendingRev ? pendingRev.newSrc : original;
    applyTrackFontSize();
    sizeTrackLayer(blockEl);
    $("trackMask").hidden = false;
    $("trackLayer").hidden = false;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  // commit=true 把 textarea 内容写回源文本并重渲染；false 丢弃
  function closeTrackSession(commit) {
    const s = state.trackSession;
    if (!s) return;
    state.trackSession = null;
    if (s.blockEl) s.blockEl.classList.remove("track-target");
    $("trackLayer").hidden = true;
    $("trackMask").hidden = true;
    if (!commit) return;
    const tab = state.tabs.find((t) => t.id === s.tabId);
    if (!tab || !tab.doc) return;
    let newLines = $("trackText").value.replace(/\r\n/g, "\n").split("\n");
    while (newLines.length && newLines[newLines.length - 1].trim() === "") newLines.pop();
    const newText = newLines.join("\n");
    const keepScroll = $("reader").scrollTop;
    if (revisingOn()) {
      // 修订模式：正文不动，diff 生成/更新待审修订
      createOrUpdateRevision(tab, s, newText);
      renderDocIntoPage(tab.doc, { resetScroll: false, scroll: keepScroll });
      renderRevMargin();
      return;
    }
    const lines = tab.doc.content.split("\n");
    const out = lines.slice(0, s.start).concat(newText === "" ? [] : newLines, lines.slice(s.end + 1));
    pushUndo(tab, "追踪编辑");
    tab.doc.content = out.join("\n");
    renderDocIntoPage(tab.doc, { resetScroll: false, scroll: keepScroll });
    renderTabs();
  }

  function bindTracking() {
    // 剪贴板图片直接嵌入（追踪编辑同样支持 Ctrl+V 粘贴截图）
    bindImagePaste($("trackText"));
    // 会话内撤消：trackText 任何改动（键入/工具栏/程序化）先快照改动前内容
    $("trackText").addEventListener("input", () => {
      const s = state.trackSession;
      if (!s) return;
      const ta = $("trackText");
      const before = s.prevValue;
      s.prevValue = ta.value;
      const now = Date.now();
      const last = s.undo[s.undo.length - 1];
      if (last && (now - last.at < 800 || last.content === before)) {
        last.at = now; // 合并：保留更早的「改动前」快照
        return;
      }
      s.undo.push({ content: before, at: now });
      if (s.undo.length > UNDO_MAX) s.undo.shift();
    });
    // capture 阶段拦截：追踪模式下块内链接/图片/复选框点击一律转为编辑
    $("reader").addEventListener("click", (e) => {
      if (!trackingOn()) return;
      if (e.target.closest("#revMargin")) return; // 批注栏内交互（卡片按钮等）放行
      const block = e.target.closest("[data-src-line]");
      if (!block) return;
      e.preventDefault();
      e.stopPropagation();
      openTrackSession(block);
    }, true);
    $("trackMask").addEventListener("click", () => closeTrackSession(true)); // 外部点击 = 保存
    $("trackMask").addEventListener("wheel", (e) => e.preventDefault(), { passive: false });
    $("trackMask").addEventListener("touchmove", (e) => e.preventDefault(), { passive: false });
    $("trackSave").addEventListener("click", () => closeTrackSession(true));
    $("trackCancel").addEventListener("click", () => closeTrackSession(false));
    $("trackSizeUp").addEventListener("click", () => adjustTrackLayerSize(5));
    $("trackSizeDown").addEventListener("click", () => adjustTrackLayerSize(-5));
    $("trackFontUp").addEventListener("click", () => adjustTrackFontSize(1));
    $("trackFontDown").addEventListener("click", () => adjustTrackFontSize(-1));
    $("trackComment").addEventListener("click", () => {
      const s = state.trackSession, tab = currentTab();
      if (!s || !tab || !tab.doc) return;
      addComment(tab, s.start, (s.original.split("\n")[0] || "").trim().slice(0, 40));
      toast("已添加批注");
    });
  }

  /* ---------------- revision & comment（修订/批注，v1.1.0） ---------------- */
  // 数据在 tab.rev = { revisions, comments }，持久化到 <doc>.md.rev.json 侧车。
  // 修订模式下追踪编辑保存 = diff 生成待审修订（正文不动）；接受才 splice 回正文。
  function revisingOn() { return $("layout").classList.contains("revising"); }

  function toggleRevising() {
    if (revisingOn()) {
      $("layout").classList.remove("revising");
      $("btnRev").classList.remove("active");
    } else {
      $("layout").classList.add("revising");
      $("btnRev").classList.add("active");
      if (!trackingOn() && currentTab() && currentTab().doc) enterTracking();
    }
  }

  function userName() { return state.cfg.author || "审阅者"; }
  function nowIso() { return new Date().toISOString().slice(0, 16).replace("T", " "); }

  // 显示标记开关：批注栏显隐（cfg.showMarkup 持久化，默认开）
  function toggleMarkup() {
    state.cfg.showMarkup = state.cfg.showMarkup === false;
    $("btnMarkup").classList.toggle("active", state.cfg.showMarkup !== false);
    saveConfig({ showMarkup: state.cfg.showMarkup });
    renderRevMargin();
  }

  // ---- 侧车加载/保存 ----
  async function loadTabRev(tab) {
    tab.rev = { revisions: [], comments: [] };
    if (!tab.doc || !tab.doc.path) return;
    const lf = (v) => String(v == null ? "" : v).replace(/\r\n?/g, "\n");
    // 嵌入数据优先（normalizeDoc 已剥离到 doc._rev）；旧 .rev.json 侧车兜底
    if (tab.doc._rev) {
      tab.rev.revisions = tab.doc._rev.revisions.map((r) => ({ ...r, oldSrc: lf(r.oldSrc), newSrc: lf(r.newSrc) }));
      tab.rev.comments = tab.doc._rev.comments.map((c) => ({ ...c, quote: lf(c.quote) }));
      return;
    }
    if (!api()) return;
    try {
      const data = await api().read_sidecar(tab.doc.path);
      if (data && typeof data === "object") {
        tab.rev.revisions = (Array.isArray(data.revisions) ? data.revisions : []).map((r) => ({ ...r, oldSrc: lf(r.oldSrc), newSrc: lf(r.newSrc) }));
        tab.rev.comments = (Array.isArray(data.comments) ? data.comments : []).map((c) => ({ ...c, quote: lf(c.quote) }));
      }
    } catch (e) {}
  }
  let revSaveTimer = 0;
  function saveTabRevDebounced(tab) {
    renderRevMargin();
    clearTimeout(revSaveTimer);
    revSaveTimer = setTimeout(() => writeTabRev(tab), 500);
  }
  function writeTabRev(tab) {
    if (!tab || !tab.rev || !tab.doc || !tab.doc.path || !api()) return;
    try {
      // v1.2.0：数据嵌入 md 本身——回写「当前内容 + 数据块」，并清理旧侧车
      api().save_file(tab.doc.path, serializeDoc(tab));
      api().remove_sidecar(tab.doc.path);
    } catch (e) {}
  }
  function flushTabRev(tab) { clearTimeout(revSaveTimer); writeTabRev(tab); }

  // ---- diff（token 级 LCS；代码块/表格等结构块退化为行级） ----
  function tokenizeSrc(s) {
    return s.match(/[\u4e00-\u9fff\u3000-\u303f]|[A-Za-z0-9_]+|\s+|./g) || [];
  }
  // 返回未合并的 op 序列 [{t:"eq"|"del"|"ins", s}]
  function diffTokens(a, b) {
    let pre = 0;
    const n = a.length, m = b.length;
    while (pre < n && pre < m && a[pre] === b[pre]) pre++;
    let suf = 0;
    while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
    const ca = a.slice(pre, n - suf), cb = b.slice(pre, m - suf);
    const N = ca.length, M = cb.length;
    const ops = [];
    if (N * M > 4e6) { // 病态大块：整体替换
      if (N) ops.push({ t: "del", s: ca.join("") });
      if (M) ops.push({ t: "ins", s: cb.join("") });
      return ops;
    }
    const dp = Array.from({ length: N + 1 }, () => new Uint16Array(M + 1));
    for (let i = N - 1; i >= 0; i--) {
      for (let j = M - 1; j >= 0; j--) {
        dp[i][j] = ca[i] === cb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    for (let k = 0; k < pre; k++) ops.push({ t: "eq", s: a[k] });
    while (i < N && j < M) {
      if (ca[i] === cb[j]) { ops.push({ t: "eq", s: ca[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: "del", s: ca[i] }); i++; }
      else { ops.push({ t: "ins", s: cb[j] }); j++; }
    }
    while (i < N) { ops.push({ t: "del", s: ca[i++] }); }
    while (j < M) { ops.push({ t: "ins", s: cb[j++] }); }
    for (let k = n - suf; k < n; k++) ops.push({ t: "eq", s: a[k] });
    return ops;
  }
  function mergeOps(ops, joiner) {
    const out = [];
    for (const op of ops) {
      const last = out[out.length - 1];
      if (last && last.t === op.t) last.s += joiner + op.s;
      else out.push({ t: op.t, s: op.s });
    }
    return out;
  }
  function isStructuralSrc(src) {
    if (/\n\s*\n/.test(src)) return true; // 多段落
    return /^\s*(```|~~~|\|)/.test(src);  // 代码围栏 / 表格：内联标记会破坏结构
  }
  // 构造标记源码：文本块 token 级；结构块 = 被删行 <del> 伪块 + 新块原样
  // 修订标记源码：ins/del 内的文本必须预转义——unstash 恢复后不再经过任何转义层
  function revEsc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function buildMarkedSrc(oldSrc, newSrc) {
    if (isStructuralSrc(oldSrc) || isStructuralSrc(newSrc)) {
      // 结构块（空行/栅栏/表格）：删除行整体置顶作删除线伪块，空行分隔后接保留行
      const ops = mergeOps(diffTokens(oldSrc.split("\n"), newSrc.split("\n")), "\n");
      const delPart = ops.filter((o) => o.t === "del").map((o) => "<del>" + revEsc(o.s) + "</del>").join("\n");
      const keepPart = ops.filter((o) => o.t !== "del").map((o) => o.s).join("\n");
      return delPart ? delPart + "\n\n" + keepPart : keepPart;
    }
    let ops = mergeOps(diffTokens(tokenizeSrc(oldSrc), tokenizeSrc(newSrc)), "");
    // ins/del op 不得跨行（marked 源按行解析）：跨行 op 拆成逐行标记，换行以 eq 承载
    const flat = [];
    for (const o of ops) {
      if (o.t !== "eq" && o.s.includes("\n")) {
        o.s.split("\n").forEach((p, i) => {
          if (i) flat.push({ t: "eq", s: "\n" });
          if (p !== "") flat.push({ t: o.t, s: p });
        });
      } else flat.push(o);
    }
    ops = flat;
    return ops.map((o) => o.t === "eq" ? o.s : "<" + o.t + ">" + revEsc(o.s) + "</" + o.t + ">").join("");
  }
  function buildRevMap(tab) {
    const map = {};
    if (!tab || !tab.rev) return map;
    for (const r of tab.rev.revisions) {
      if (r.status === "pending") map[r.line] = { oldSrc: r.oldSrc, marked: buildMarkedSrc(r.oldSrc, r.newSrc) };
    }
    return map;
  }

  // ---- 修订创建/接受/拒绝 ----
  function nextRevId(tab) {
    let mx = 0;
    (tab.rev.revisions || []).forEach((r) => { const n = parseInt(String(r.id).slice(1), 10); if (n > mx) mx = n; });
    return "r" + (mx + 1);
  }
  function nextCmtId(tab) {
    let mx = 0;
    (tab.rev.comments || []).forEach((c) => { const n = parseInt(String(c.id).slice(1), 10); if (n > mx) mx = n; });
    return "c" + (mx + 1);
  }
  // 修订模式下追踪编辑保存：创建/更新待审修订（正文不动）。
  // oldSrc/newSrc 统一规范化为 LF——markdown.js parse 会规范化 \r\n，两侧必须一致才能锚定替换
  function createOrUpdateRevision(tab, s, newText) {
    if (!tab.rev) tab.rev = { revisions: [], comments: [] };
    const oldSrc = String(s.original).replace(/\r\n?/g, "\n");
    const newSrc = String(newText).replace(/\r\n?/g, "\n");
    if (newSrc === oldSrc) return; // 无变化不创建
    let rev = tab.rev.revisions.find((r) => r.status === "pending" && r.line === s.start);
    if (rev) {
      rev.newSrc = newSrc; rev.time = nowIso();
    } else {
      rev = { id: nextRevId(tab), line: s.start, oldSrc, newSrc, author: userName(), time: nowIso(), status: "pending" };
      tab.rev.revisions.push(rev);
    }
    saveTabRevDebounced(tab);
  }
  // 接受修订：splice 回正文 + 平移更大行号的锚点。
  // 比较前对当前内容做同样的 LF 规范化；接受后正文统一为 LF（与 marked 渲染管线一致）
  function acceptRevision(tab, rev) {
    const lines = tab.doc.content.split("\n");
    const oldArr = rev.oldSrc.split("\n");
    const cur = lines.slice(rev.line, rev.line + oldArr.length).join("\n").replace(/\r\n?/g, "\n");
    tab.rev.revisions = tab.rev.revisions.filter((r) => r !== rev);
    if (cur !== rev.oldSrc) { toast("原文已变化，该修订已丢弃"); return; }
    pushUndo(tab, "接受修订");
    const newArr = rev.newSrc === "" ? [] : rev.newSrc.split("\n");
    const out = lines.slice(0, rev.line).concat(newArr, lines.slice(rev.line + oldArr.length)).join("\n");
    tab.doc.content = out.replace(/\r\n?/g, "\n");
    const delta = newArr.length - oldArr.length;
    if (delta !== 0) {
      tab.rev.revisions.forEach((r) => { if (r.line > rev.line) r.line += delta; });
      tab.rev.comments.forEach((c) => { if (c.line > rev.line) c.line += delta; });
    }
    renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
    renderTabs();
    saveTabRevDebounced(tab);
  }
  function rejectRevision(tab, rev) {
    tab.rev.revisions = tab.rev.revisions.filter((r) => r !== rev);
    renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
    saveTabRevDebounced(tab);
  }
  function acceptAllRevisions(tab) {
    const pending = tab.rev.revisions.filter((r) => r.status === "pending").sort((a, b) => b.line - a.line);
    pending.forEach((r) => acceptRevision(tab, r));
    if (pending.length) toast("已接受 " + pending.length + " 条修订");
  }
  function rejectAllRevisions(tab) {
    const n = tab.rev.revisions.filter((r) => r.status === "pending").length;
    tab.rev.revisions = tab.rev.revisions.filter((r) => r.status !== "pending");
    renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
    saveTabRevDebounced(tab);
    if (n) toast("已拒绝 " + n + " 条修订");
  }

  // ---- 批注 ----
  function addComment(tab, line, quote) {
    if (!tab.rev) tab.rev = { revisions: [], comments: [] };
    tab.rev.comments.push({ id: nextCmtId(tab), line, quote: String(quote).replace(/\r\n?/g, "\n"), resolved: false, author: userName(), time: nowIso(), replies: [] });
    renderRevMargin();
    saveTabRevDebounced(tab);
  }
  function addCommentReply(tab, cmtId, text) {
    const c = tab.rev.comments.find((x) => x.id === cmtId);
    if (!c || !text.trim()) return;
    c.replies.push({ author: userName(), time: nowIso(), text: text.trim() });
    renderRevMargin();
    saveTabRevDebounced(tab);
  }
  function setCommentResolved(tab, cmtId, resolved) {
    const c = tab.rev.comments.find((x) => x.id === cmtId);
    if (!c) return;
    c.resolved = resolved;
    renderRevMargin();
    saveTabRevDebounced(tab);
  }
  function deleteComment(tab, cmtId) {
    tab.rev.comments = tab.rev.comments.filter((x) => x.id !== cmtId);
    renderRevMargin();
    saveTabRevDebounced(tab);
  }

  // ---- 侧边批注栏（Word 式）：修订/批注卡片 + 正文锚点高亮 ----
  function marginVisible(tab) {
    if (state.cfg.showMarkup === false) return false;
    if (!tab || !tab.rev) return false;
    return Boolean((tab.rev.revisions && tab.rev.revisions.length) || (tab.rev.comments && tab.rev.comments.length));
  }
  // 正文锚点块高亮：修订=红调、批注=黄调（可叠加），取代旧角标
  function applyRevHosts() {
    const content = $("content");
    content.querySelectorAll(".rev-host, .cmt-host, .rev-flash").forEach((el) => el.classList.remove("rev-host", "cmt-host", "rev-flash"));
    const tab = currentTab();
    if (!tab || !tab.rev) return;
    tab.rev.revisions.forEach((r) => {
      if (r.status !== "pending") return;
      const block = content.querySelector('[data-src-line="' + r.line + '"]');
      if (block) block.classList.add("rev-host");
    });
    tab.rev.comments.forEach((c) => {
      if (c.resolved) return; // 已解决批注不再高亮
      const block = content.querySelector('[data-src-line="' + c.line + '"]');
      if (block) block.classList.add("cmt-host");
    });
  }
  function rmBtn(cls, text, fn) {
    const b = document.createElement("button");
    b.className = cls;
    b.textContent = text;
    b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
    return b;
  }
  function renderRevMargin() {
    const margin = $("revMargin");
    if (!margin) return;
    const tab = currentTab();
    applyRevHosts(); // 宿主高亮与卡片同源同步（批注/修订变更不经整篇重渲染时也生效）
    if (!marginVisible(tab)) { margin.hidden = true; margin.innerHTML = ""; return; }
    margin.hidden = false;
    margin.innerHTML = "";
    const revs = tab.rev.revisions.filter((r) => r.status === "pending");
    const openC = tab.rev.comments.filter((c) => !c.resolved);
    const doneC = tab.rev.comments.filter((c) => c.resolved);
    // 头部：统计 + 全部接受/拒绝
    const head = document.createElement("div");
    head.className = "rm-head";
    const stats = document.createElement("span");
    stats.className = "rm-stats";
    stats.textContent = revs.length + " 修订 · " + openC.length + " 批注" + (doneC.length ? " · " + doneC.length + " 已解决" : "");
    head.appendChild(stats);
    if (revs.length) {
      head.appendChild(rmBtn("mini", "全部接受", () => acceptAllRevisions(tab)));
      head.appendChild(rmBtn("mini", "全部拒绝", () => rejectAllRevisions(tab)));
    }
    margin.appendChild(head);
    // 修订卡片：摘要（悬停看 old→new）+ 行内接受/拒绝
    revs.forEach((r) => {
      const card = document.createElement("div");
      card.className = "rm-card rm-rev";
      card.setAttribute("data-line", r.line);
      const lineTag = document.createElement("div");
      lineTag.className = "rm-line";
      lineTag.textContent = "± 修订 · L" + (r.line + 1);
      const sum = document.createElement("div");
      sum.className = "rm-sum";
      sum.textContent = (r.newSrc.split("\n")[0] || "(空)").slice(0, 60);
      sum.title = "原文：\n" + r.oldSrc + "\n\n改为：\n" + r.newSrc;
      const ops = document.createElement("div");
      ops.className = "rm-ops";
      ops.appendChild(rmBtn("sc-btn", "接受", () => acceptRevision(tab, r)));
      ops.appendChild(rmBtn("sc-btn", "拒绝", () => rejectRevision(tab, r)));
      card.appendChild(lineTag); card.appendChild(sum); card.appendChild(ops);
      bindCardLink(card, r.line);
      margin.appendChild(card);
    });
    // 批注卡片：引文 + 回复线程 + 回复输入 + 解决/重开/删除
    tab.rev.comments.forEach((c) => {
      const card = document.createElement("div");
      card.className = "rm-card rm-cmt" + (c.resolved ? " rm-resolved" : "");
      card.setAttribute("data-line", c.line);
      card.setAttribute("data-cmt", c.id);
      const lineTag = document.createElement("div");
      lineTag.className = "rm-line";
      lineTag.textContent = "💬 批注 · L" + (c.line + 1) + (c.resolved ? " · 已解决" : "");
      const who = document.createElement("div");
      who.className = "rm-who";
      who.textContent = c.author + " · " + (c.time || "");
      const quote = document.createElement("div");
      quote.className = "rm-quote";
      quote.textContent = c.quote;
      card.appendChild(lineTag); card.appendChild(who); card.appendChild(quote);
      const thread = document.createElement("div");
      thread.className = "rm-thread";
      (c.replies || []).forEach((rp) => {
        const m = document.createElement("div");
        m.className = "rm-msg rm-reply";
        const w = document.createElement("div");
        w.className = "rm-who";
        w.textContent = rp.author + " · " + (rp.time || "");
        m.appendChild(w);
        m.appendChild(document.createTextNode(rp.text));
        thread.appendChild(m);
      });
      card.appendChild(thread);
      const ops = document.createElement("div");
      ops.className = "rm-ops";
      ops.appendChild(rmBtn("sc-btn", c.resolved ? "重开" : "解决", () => setCommentResolved(tab, c.id, !c.resolved)));
      ops.appendChild(rmBtn("sc-btn", "删除", () => deleteComment(tab, c.id)));
      card.appendChild(ops);
      if (!c.resolved) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "rm-input";
        input.placeholder = "回复…（Enter 发送）";
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && input.value.trim()) {
            addCommentReply(tab, c.id, input.value);
            const inp = $("revMargin").querySelector('.rm-card[data-cmt="' + c.id + '"] .rm-input');
            if (inp) inp.focus();
          }
          e.stopPropagation();
        });
        card.appendChild(input);
      }
      bindCardLink(card, c.line);
      margin.appendChild(card);
    });
    positionRevMargin();
  }
  // 卡片 ↔ 正文锚点联动：悬停高亮块，点击滚动定位
  function bindCardLink(card, line) {
    card.addEventListener("mouseenter", () => {
      const block = $("content").querySelector('[data-src-line="' + line + '"]');
      if (block) block.classList.add("rev-flash");
    });
    card.addEventListener("mouseleave", () => {
      const block = $("content").querySelector('[data-src-line="' + line + '"]');
      if (block) block.classList.remove("rev-flash");
    });
    card.addEventListener("click", () => jumpToLine(line));
  }
  // 批注栏定位：left = 内容列右缘 + 24（窗口不够宽时钳到视口右缘覆盖内容边）；
  // 卡片 top 对齐锚点块在滚动空间中的位置，碰撞下推
  function positionRevMargin() {
    const margin = $("revMargin");
    if (!margin || margin.hidden) return;
    const reader = $("reader"), content = $("content");
    const readerRect = reader.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    let left = contentRect.left - readerRect.left + content.offsetWidth + 24;
    const maxLeft = reader.clientWidth - 296;
    left = maxLeft > 40 ? Math.min(left, maxLeft) : Math.max(16, reader.clientWidth - 296);
    margin.style.left = Math.max(16, left) + "px";
    const base = contentRect.top - readerRect.top + reader.scrollTop;
    const off = margin.offsetTop; // 容器自身在滚动空间中的偏移（卡片 top 为容器内坐标）
    const head = margin.querySelector(".rm-head");
    let prevBottom = head ? head.offsetTop + head.offsetHeight : 0;
    margin.querySelectorAll(".rm-card").forEach((card) => {
      const line = card.getAttribute("data-line");
      const block = line != null ? content.querySelector('[data-src-line="' + line + '"]') : null;
      const want = block ? base + (block.getBoundingClientRect().top - contentRect.top) - off : prevBottom + 10;
      const top = Math.max(want, prevBottom + 10);
      card.style.top = top + "px";
      prevBottom = top + card.offsetHeight;
    });
  }
  function jumpToLine(line) {
    // 分段模式：目标段未加载时先加载，再按块定位（返回 true 供自检断言）
    if (segState) {
      const i = segmentForLine(line);
      loadSegment(i);
      const w = segState.wrappers[i];
      const reader = $("reader");
      const block = w.querySelector('[data-src-line="' + line + '"]') || w;
      const r = block.getBoundingClientRect();
      const rr = reader.getBoundingClientRect();
      reader.scrollTop = Math.max(0, reader.scrollTop + (r.top - rr.top) - reader.clientHeight * 0.3);
      updateSegmentWindow(true);
      return true;
    }
    const block = $("content").querySelector('[data-src-line="' + line + '"]');
    if (!block) { toast("原文已变化，锚点失效"); return; }
    block.scrollIntoView({ block: "center" });
  }

  // ---- 编辑器行号栏 ----
  // textarea 软换行后，一个逻辑行可能占多个可视行；行号栏按"每逻辑行一个
  // 号块"渲染，块高 = 该行在 textarea 内的实际换行高度。测量用 Canvas
  // 逐字符贪心折行模拟（等宽字体，字符宽度缓存），不依赖 DOM 布局，
  // 规避隐藏镜像元素在 WebView2 下的排版怪癖。
  let lastGutterLines = -1;
  let lastGutterWidth = -1;
  let gutterPrefix = []; // 前缀和：逻辑行 N 顶部在 textarea 内容中的 y 偏移（反向同步用）
  let wrapCtx = null;
  const charWCache = new Map();
  function getWrapCtx(ed) {
    if (!wrapCtx) wrapCtx = document.createElement("canvas").getContext("2d");
    const cs = getComputedStyle(ed);
    wrapCtx.font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
    return wrapCtx;
  }
  function charW(ctx, ch) {
    let w = charWCache.get(ch);
    if (w === undefined) {
      w = ctx.measureText(ch).width;
      if (charWCache.size > 4096) charWCache.clear();
      charWCache.set(ch, w);
    }
    return w;
  }
  // 模拟 Chromium pre-wrap 折行：CJK 等非 ASCII 逐字可断；ASCII 词保持完整
  // （词宽超行才硬断）；行尾空格悬挂不计入下一行；\t 按 tab-size 4 推进。
  function visualLineCount(ctx, s, contentW, spaceW) {
    if (!s) return 1;
    let count = 1, x = 0, i = 0;
    const n = s.length;
    const tabStop = 4 * spaceW;
    while (i < n) {
      const ch = s[i];
      if (ch === " ") {
        let j = i;
        while (j < n && s[j] === " ") j++;
        const w = (j - i) * spaceW;
        if (x + w <= contentW) x += w; // 放得下随行；放不下悬挂行尾
        i = j;
        continue;
      }
      if (ch === "\t") {
        x = Math.max(x + spaceW, Math.ceil(x / tabStop) * tabStop);
        i++;
        continue;
      }
      const isAscii = ch >= "!" && ch <= "~";
      if (isAscii) {
        let k = i;
        while (k < n && s[k] >= "!" && s[k] <= "~") k++;
        let ww = 0;
        for (let c = i; c < k; c++) ww += charW(ctx, s[c]);
        if (x + ww <= contentW) { x += ww; i = k; continue; }
        if (ww <= contentW) { count++; x = ww; i = k; continue; } // 整词换行
        for (let c = i; c < k; c++) { // 超长词硬断
          const w = charW(ctx, s[c]);
          if (x + w > contentW) { count++; x = 0; }
          x += w;
        }
        i = k;
        continue;
      }
      const w = charW(ctx, ch);
      if (x + w <= contentW) { x += w; }
      else { count++; x = w; }
      i++;
    }
    return count;
  }
  function measureLineHeights(ed, lines) {
    const ctx = getWrapCtx(ed);
    const cs = getComputedStyle(ed);
    const baseW = Math.max(0, ed.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
    const lh = parseFloat(cs.lineHeight) || 23;
    const spaceW = charW(ctx, " ");
    const totalAt = (w) => {
      let t = 0;
      for (let i = 0; i < lines.length; i++) t += visualLineCount(ctx, lines[i], w, spaceW) * lh;
      return t;
    };
    // 宽度校准：模拟折行与浏览器规则存在细微差异时，以 textarea 实际内容高
    // （scrollHeight - 上下内边距）为准，在 ±40px 内寻找使总高一致的排版宽度，
    // 消除系统性 ±1 行偏差。仅在基准宽度失配时触发（常见场景零开销）。
    let bestW = baseW;
    const actual = Math.max(0, ed.scrollHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom));
    let bestErr = Math.abs(totalAt(baseW) - actual);
    // 宽度校准要全量扫描最多 81 次；行数多时跳过（用基准宽度），否则大文档
    // 进入编辑模式会卡死数十秒。校准只对常规文档有意义（±1 行偏差）。
    if (lines.length && lines.length <= 3000 && bestErr > lh / 2) {
      for (let d = -80; d <= 80; d += 2) {
        const err = Math.abs(totalAt(baseW + d) - actual);
        if (err < bestErr) { bestErr = err; bestW = baseW + d; }
        if (err <= 1) break;
      }
    }
    const hs = new Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      hs[i] = visualLineCount(ctx, lines[i], bestW, spaceW) * lh;
    }
    return hs;
  }
  function updateEditorGutter() {
    const ed = $("editor"), g = $("editorGutter");
    if (!ed || !g) return;
    const lines = ed.value.split("\n");
    const n = lines.length;
    // 超大文档（>2 万行）：逐行号块 DOM 与折行测量代价过高，隐藏行号栏
    // （反向同步随之停用，编辑本身不受影响）
    if (n > 20000) {
      if (lastGutterLines !== n) {
        g.innerHTML = "";
        g.hidden = true;
        gutterPrefix = [];
        lastGutterLines = n;
        lastGutterWidth = ed.clientWidth;
      }
      return;
    }
    g.hidden = false;
    const cw = ed.clientWidth;
    if (n !== lastGutterLines || cw !== lastGutterWidth) {
      const hs = measureLineHeights(ed, lines);
      const lh = parseFloat(getComputedStyle(ed).lineHeight) || 23;
      const parts = new Array(n);
      gutterPrefix = new Array(n + 1);
      gutterPrefix[0] = 0;
      for (let i = 0; i < n; i++) {
        const h = Math.max(lh, hs[i]);
        parts[i] = '<div class="gline" style="height:' + h + 'px">' + (i + 1) + "</div>";
        gutterPrefix[i + 1] = gutterPrefix[i] + h;
      }
      g.innerHTML = parts.join("");
      lastGutterLines = n;
      lastGutterWidth = cw;
      // 本轮测量可能伴随布局变化（如滚动条出现改变排版宽度），
      // 下一帧复查宽度，变化则重测一次（收敛即停）
      requestAnimationFrame(() => {
        if ($("editor") && $("editor").clientWidth !== lastGutterWidth) updateEditorGutter();
      });
    }
    g.scrollTop = ed.scrollTop;
  }

  // ---- 编辑位置 → 预览跟随 ----
  // 预览顶层块带 data-src-line（源行锚点，markdown.js 注入）；光标所在逻辑行
  // 落入哪个块，就把该块滚到预览视口上部约 1/4 处。rAF 合并高频 selectionchange。
  function caretLine() {
    const ed = $("editor");
    const v = ed.value.slice(0, ed.selectionStart || 0);
    let n = 1;
    for (let i = v.indexOf("\n"); i !== -1; i = v.indexOf("\n", i + 1)) n++;
    return n; // 1 基
  }
  function syncPreviewToCaret() {
    if (!state.editMode) return;
    const reader = $("reader"), content = $("content");
    const anchors = content.querySelectorAll("[data-src-line]");
    const cl = caretLine();
    let target = null;
    for (const a of anchors) {
      const ln = parseInt(a.getAttribute("data-src-line"), 10);
      if (isNaN(ln)) continue;
      if (ln + 1 <= cl) target = a;
      else break;
    }
    if (!target) { reader.scrollTop = 0; return; }
    const top = target.getBoundingClientRect().top - reader.getBoundingClientRect().top + reader.scrollTop;
    const dest = Math.max(0, top - reader.clientHeight * 0.25);
    if (Math.abs(reader.scrollTop - dest) > 2) {
      // .reader 的 scroll-behavior: smooth 会让赋值变成动画（同步读仍为旧值），
      // 编辑跟随必须即时定位，临时切 auto；同时上锁，本次滚动引发的
      // reader scroll 事件不得反向驱动编辑器（防循环）
      const prev = reader.style.scrollBehavior;
      reader.style.scrollBehavior = "auto";
      reader.scrollTop = dest;
      reader.style.scrollBehavior = prev;
      previewScrollLockUntil = Date.now() + 150;
    }
  }

  // ---- 预览滚动 → 编辑器跟随（反向同步）----
  // 用户浏览预览时，编辑器滚动到视口上部 1/4 处块所对应的源行。
  let previewScrollLockUntil = 0;
  function syncEditorToPreview() {
    if (!state.editMode) return;
    if (!gutterPrefix.length) return;
    const reader = $("reader"), ed = $("editor");
    const targetY = reader.scrollTop + reader.clientHeight * 0.25;
    const anchors = $("content").querySelectorAll("[data-src-line]");
    const readerTop = reader.getBoundingClientRect().top;
    let line = 0;
    for (const a of anchors) {
      const top = a.getBoundingClientRect().top - readerTop + reader.scrollTop;
      if (top > targetY) break;
      const ln = parseInt(a.getAttribute("data-src-line"), 10);
      if (!isNaN(ln)) line = ln;
    }
    const dest = Math.max(0, (gutterPrefix[line] || 0) - ed.clientHeight * 0.25);
    if (Math.abs(ed.scrollTop - dest) > 2) ed.scrollTop = dest;
  }
  let previewSyncRaf = 0;
  function queuePreviewSync() {
    if (previewSyncRaf) return;
    previewSyncRaf = requestAnimationFrame(() => {
      previewSyncRaf = 0;
      try { syncPreviewToCaret(); } catch (e) {}
    });
  }

  // ---- 分栏：实时预览 + 分隔线拖拽 ----
  let previewTimer = null;
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreviewNow, 500);
  }
  function renderPreviewNow() {
    clearTimeout(previewTimer);
    const tab = currentTab();
    if (!tab || !tab.doc || !state.editMode) return;
    // 超大文档跳过逐键实时渲染（>200KB），退出编辑模式时统一重渲染
    if ((tab.doc.content || "").length > 200000) return;
    renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
    // 重渲染后锚点已刷新，立即跟随当前编辑位置
    syncPreviewToCaret();
  }

  function bindSplitDivider() {
    const div = $("splitDivider"), pane = $("editorPane"), wrap = editorWrap();
    if (!div || !pane || !wrap) return;
    let dragging = false, startX = 0, startW = 0, raf = 0, pendingW = 0;
    const applyW = () => {
      // 单一宽度来源：.layout 上的 --split-w（窗格与预览预留边距共用）
      $("layout").style.setProperty("--split-w", pendingW + "px");
      state.splitWidth = pendingW;
    };
    div.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      startX = e.clientX;
      startW = pane.getBoundingClientRect().width;
      div.classList.add("dragging");
      document.body.style.cursor = "col-resize";
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const maxW = wrap.clientWidth - 160;
      pendingW = Math.min(maxW, Math.max(300, startW + (e.clientX - startX)));
      if (!raf) {
        raf = requestAnimationFrame(() => { raf = 0; applyW(); }); // rAF 节流重排
      }
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      div.classList.remove("dragging");
      document.body.style.cursor = "";
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      applyW(); // 同步落地，保证拖拽结束状态确定
      if (state.splitWidth) saveConfig({ splitWidth: Math.round(state.splitWidth) });
    });
  }

  function bindEditor() {
    $("btnEdit").addEventListener("click", toggleEditor);
    $("btnTrack").addEventListener("click", toggleTracking);
    $("btnRev").addEventListener("click", toggleRevising);
    $("btnMarkup").addEventListener("click", toggleMarkup);
    $("editor").addEventListener("input", () => {
      const tab = currentTab();
      if (!tab || !tab.doc) return;
      pushUndo(tab, "编辑"); // 先快照旧内容（800ms 内连续输入合并为一步）
      tab.doc.content = $("editor").value;
      renderTabs();
    });
    $("editor").addEventListener("input", updateEditorGutter);
    $("editor").addEventListener("input", schedulePreview);
    // 剪贴板图片直接嵌入文档（截图/复制图片 → Ctrl+V）
    bindImagePaste($("editor"));
    $("editor").addEventListener("scroll", () => {
      const g = $("editorGutter");
      if (g) g.scrollTop = $("editor").scrollTop;
    });
    // 光标移动（输入/点击/方向键）→ 预览跟随编辑位置
    document.addEventListener("selectionchange", queuePreviewSync);
    // 宽度变化（拖分隔线/窗口缩放/滚动条出现）→ 行号高度重测
    if (window.ResizeObserver) {
      new ResizeObserver(() => updateEditorGutter()).observe($("editor"));
    }
    bindSplitDivider();
  }

  /* ---------------- format toolbar（编辑窗格 / 追踪层共用，v1.6.0） ---------------- */
  // 对 textarea 选区做 Markdown 包裹/行前缀/插入；完成后派发 input 事件——
  // 编辑器侧自动接入撤消栈（pushUndo）与实时预览，追踪层仅更新内容（保存时统一写回）。
  const FMT_ACTIONS = [
    { id: "bold", label: "<span class='fb'>B</span>", title: "加粗 **文本**" },
    { id: "italic", label: "<span class='fi'>I</span>", title: "斜体 *文本*" },
    { id: "strike", label: "<span class='fs'>S</span>", title: "删除线 ~~文本~~" },
    { id: "code", label: "<span class='fc'>&lt;/&gt;</span>", title: "行内代码 `代码`" },
    { sep: true },
    { id: "h2", label: "H2", title: "标题 ## " },
    { id: "quote", label: "❝", title: "引用 > " },
    { id: "ul", label: "•—", title: "无序列表 - " },
    { id: "ol", label: "1.␍", title: "有序列表 1. 2. 3." },
    { sep: true },
    { id: "link", label: "链接", title: "链接 [文本](地址)" },
    { id: "image", label: "图片", title: "插入图片（原图嵌入文档，支持 Ctrl+V 粘贴截图）" },
    { id: "center", label: "居中", title: "居中块 :::center … :::" },
    { sep: true },
    { id: "table", label: "表格", title: "插入表格模板" },
    { id: "codeblock", label: "代码块", title: "代码块 ``` 围栏" },
  ];
  const FMT_TABLE = "| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |";

  // 包裹型（加粗/斜体/删除线/行内代码）：已包裹则剥除（切换），空选区插入占位符
  function taWrapSel(ta, marker, placeholder) {
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    if (val.slice(s - marker.length, s) === marker && val.slice(e, e + marker.length) === marker) {
      ta.value = val.slice(0, s - marker.length) + val.slice(s, e) + val.slice(e + marker.length);
      ta.setSelectionRange(s - marker.length, e - marker.length);
      return;
    }
    const sel = val.slice(s, e) || placeholder;
    ta.value = val.slice(0, s) + marker + sel + marker + val.slice(e);
    ta.setSelectionRange(s + marker.length, s + marker.length + sel.length);
  }

  // 行前缀型（标题/引用/列表）：作用于选区覆盖的每一行；全部已带前缀则剥除（切换）
  function taLinePrefix(ta, kind) {
    const P = {
      h2: { add: (l) => "## " + l, re: /^##\s?/ },
      quote: { add: (l) => "> " + l, re: /^>\s?/ },
      ul: { add: (l) => "- " + l, re: /^[-*+]\s+/ },
      ol: { add: (l, i) => (i + 1) + ". " + l, re: /^\d+\.\s+/ },
    }[kind];
    if (!P) return;
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    const ls = val.lastIndexOf("\n", s - 1) + 1;
    let le = val.indexOf("\n", e);
    if (le === -1) le = val.length;
    const lines = val.slice(ls, le).split("\n");
    const marked = lines.filter((l) => l.trim() !== "").every((l) => P.re.test(l));
    const out = lines.map((l, i) => {
      if (l.trim() === "") return l;
      if (marked) return l.replace(P.re, "");
      return P.re.test(l) ? l : P.add(l, i);
    });
    const newText = out.join("\n");
    ta.value = val.slice(0, ls) + newText + val.slice(le);
    ta.setSelectionRange(ls, ls + Math.max(0, e - ls + newText.length - (le - ls)));
  }

  // 居中块 :::center … :::（切换；空选区插入占位）
  function taCenter(ta) {
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    const ls = val.lastIndexOf("\n", s - 1) + 1;
    let le = val.indexOf("\n", e);
    if (le === -1) le = val.length;
    const lines = val.slice(ls, le).split("\n");
    if (/^\s*:::center\s*$/.test(lines[0] || "") && /^\s*:::\s*$/.test(lines[lines.length - 1] || "")) {
      const inner = lines.slice(1, -1).join("\n");
      ta.value = val.slice(0, ls) + inner + val.slice(le);
      ta.setSelectionRange(ls, ls + inner.length);
      return;
    }
    const inner = val.slice(s, e) || "居中内容";
    const newText = ":::center\n" + (val.slice(ls, le).trim() ? val.slice(ls, le) : inner) + "\n:::";
    ta.value = val.slice(0, ls) + newText + val.slice(le);
    ta.setSelectionRange(ls, ls + newText.length);
  }

  // 代码块围栏（切换；空选区插入占位）
  function taCodeBlock(ta) {
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    const ls = val.lastIndexOf("\n", s - 1) + 1;
    let le = val.indexOf("\n", e);
    if (le === -1) le = val.length;
    const lines = val.slice(ls, le).split("\n");
    if (/^\s*```/.test(lines[0] || "") && /^\s*```\s*$/.test(lines[lines.length - 1] || "")) {
      const inner = lines.slice(1, -1).join("\n");
      ta.value = val.slice(0, ls) + inner + val.slice(le);
      ta.setSelectionRange(ls, ls + inner.length);
      return;
    }
    const block = val.slice(ls, le).trim() ? val.slice(ls, le) : (val.slice(s, e) || "代码");
    const newText = "```\n" + block + "\n```";
    ta.value = val.slice(0, ls) + newText + val.slice(le);
    ta.setSelectionRange(ls, ls + newText.length);
  }

  // 链接：[选区文本](https://) 并选中地址段便于直接粘贴
  function taLink(ta) {
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    const text = val.slice(s, e) || "链接文本";
    const ins = "[" + text + "](https://)";
    ta.value = val.slice(0, s) + ins + val.slice(e);
    const urlStart = s + text.length + 3;
    ta.setSelectionRange(urlStart, urlStart + 8);
  }

  // 嵌入图片：选图/粘贴 → 读字节 → 内容哈希 id → 入 doc._media → 插入短引用
  // mdr-media://id（原图存文末媒体块，像 Word 一样文档自带图片）。
  function mediaHash(b64) {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < b64.length; i++) {
      const c = b64.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
  }

  // 剪贴板图片直接嵌入（截图/复制图片 → Ctrl+V）；编辑窗格与追踪编辑共用
  function bindImagePaste(ta) {
    if (!ta) return;
    ta.addEventListener("paste", async (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.type && it.type.startsWith("image/")) {
          e.preventDefault();
          const file = it.getAsFile();
          if (!file) return;
          const dataUrl = await new Promise((res) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result || ""));
            r.readAsDataURL(file);
          });
          await insertImageData(ta, dataUrl);
          return;
        }
      }
    });
  }

  // 预览模式 Ctrl+V：图片直接嵌入并追加到文末（编辑/追踪模式由各自窗格处理）。
  // 之前预览模式粘贴无任何反馈，用户会误以为图片已加入。
  function bindPreviewPaste() {
    document.addEventListener("paste", async (e) => {
      const tgt = e.target;
      if (tgt && (tgt.tagName === "TEXTAREA" || tgt.tagName === "INPUT" || tgt.isContentEditable)) return;
      if (state.editMode || state.trackSession) return;
      const tab = currentTab();
      if (!tab || !tab.doc) return;
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.type && it.type.startsWith("image/")) {
          e.preventDefault();
          const file = it.getAsFile();
          if (!file) return;
          const dataUrl = await new Promise((res) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result || ""));
            r.readAsDataURL(file);
          });
          await appendImageToDoc(dataUrl);
          return;
        }
      }
    });
  }

  // 把图片 data URL 嵌入当前文档并追加到文末（预览粘贴 / 主工具栏「插入图片」共用）
  async function appendImageToDoc(dataUrl) {
    const tab = currentTab();
    if (!tab || !tab.doc) return false;
    const m = String(dataUrl || "").match(/^data:([^;]+);base64,([\s\S]*)$/);
    if (!m) return false;
    const id = mediaHash(m[2]);
    if (!tab.doc._media) tab.doc._media = {};
    if (!tab.doc._media[id]) tab.doc._media[id] = { mime: m[1], data: m[2] };
    const base = String(tab.doc.content || "").replace(/\n*$/, "\n");
    applyDocContent(tab, base + "\n![图片](mdr-media://" + id + ")\n", "嵌入图片");
    const kb = Math.max(1, Math.round((m[2].length * 3) / 4 / 1024));
    toast("已嵌入图片并追加到文末（约 " + kb + " KB），按 Ctrl+S 保存");
    return true;
  }

  // 主工具栏「插入图片」：编辑/追踪模式在光标处插入（同格式栏），
  // 阅读（预览）模式嵌入并追加到文末——主界面的图片嵌入入口。
  async function insertImageMain() {
    if (state.trackSession) { taImage($("trackText")); return; }
    if (state.editMode) { taImage($("editor")); return; }
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("先打开或新建一个文件"); return; }
    const A = api();
    if (!A || !A.pick_image) { toast("当前版本无法选择本地图片"); return; }
    let picked = "";
    try { picked = (await A.pick_image()) || ""; } catch (e) { return; }
    if (!picked) return; // 用户取消
    let dataUrl = picked;
    if (!/^data:image\//i.test(dataUrl)) {
      try { dataUrl = (await A.read_image_abs(picked)) || ""; } catch (e) { dataUrl = ""; }
    }
    if (!/^data:image\//i.test(dataUrl)) { toast("无法读取图片文件（图片需小于25MB）"); return; }
    await appendImageToDoc(dataUrl);
  }

  /* ---------------- 阅读模式行号（视图 → 显示行号） ---------------- */
  // 渲染器在顶层块上注入 data-src-line（0 基，分段模式经 lineOffset 映射回全文行号）；
  // 开启时给每个带锚点的块挂一个绝对定位行号标签（随块高度自动对齐，滚动零重算）。
  function decorateLineNumbers(root) {
    if (!root || state.cfg.lineNumbers !== true) return;
    const hosts = (root.classList && root.classList.contains("doc-segmented"))
      ? Array.from(root.querySelectorAll(".seg")).flatMap((s) => Array.from(s.children))
      : Array.from(root.children);
    hosts.forEach((el) => {
      if (!el.getAttribute) return;
      const line = el.getAttribute("data-src-line");
      if (line == null) return;
      if (el.querySelector(":scope > .mdr-ln")) return; // 已装饰（分段重载幂等）
      el.classList.add("mdr-ln-host");
      const sp = document.createElement("span");
      sp.className = "mdr-ln";
      sp.textContent = String(parseInt(line, 10) + 1);
      el.insertBefore(sp, el.firstChild);
    });
  }

  function stripLineNumbers(root) {
    if (!root) return;
    root.querySelectorAll(".mdr-ln").forEach((el) => el.remove());
    root.querySelectorAll(".mdr-ln-host").forEach((el) => el.classList.remove("mdr-ln-host"));
  }

  function applyLineNumbers() {
    const content = $("content");
    if (!content) return;
    const on = state.cfg.lineNumbers === true;
    content.classList.toggle("linenum", on);
    if (on) decorateLineNumbers(content);
    else stripLineNumbers(content);
  }

  function toggleLineNumbers() {
    state.cfg.lineNumbers = state.cfg.lineNumbers !== true;
    saveConfig({ lineNumbers: state.cfg.lineNumbers });
    applyLineNumbers();
    toast(state.cfg.lineNumbers ? "行号已显示" : "行号已隐藏");
  }

  async function insertImageData(ta, pathOrDataUrl) {
    const A = api();
    let dataUrl = String(pathOrDataUrl || "");
    if (!/^data:image\//i.test(dataUrl)) {
      if (!A || !A.read_image_abs) { toast("当前环境不支持嵌入图片"); return; }
      try { dataUrl = (await A.read_image_abs(dataUrl)) || ""; } catch (e) { dataUrl = ""; }
    }
    if (!/^data:image\//i.test(dataUrl)) { toast("无法读取图片文件（仅图片、≤25MB）"); return; }
    const m = dataUrl.match(/^data:([^;]+);base64,([\s\S]*)$/);
    if (!m) { toast("图片格式不支持"); return; }
    const tab = (state.trackSession && state.tabs.find((t) => t.id === state.trackSession.tabId)) || currentTab();
    if (!tab || !tab.doc) { toast("没有打开的文档"); return; }
    const id = mediaHash(m[2]);
    if (!tab.doc._media) tab.doc._media = {};
    if (!tab.doc._media[id]) tab.doc._media[id] = { mime: m[1], data: m[2] };
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    const alt = val.slice(s, e) || "图片";
    const ins = "![" + alt + "](mdr-media://" + id + ")";
    ta.value = val.slice(0, s) + ins + val.slice(e);
    ta.setSelectionRange(s + ins.length, s + ins.length);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
    const kb = Math.max(1, Math.round((m[2].length * 3) / 4 / 1024));
    toast("已嵌入图片（约 " + kb + " KB）");
  }

  async function taImage(ta) {
    const A = api();
    if (!A || !A.pick_image) { toast("浏览器模式无法选择本地图片"); return; }
    let picked = "";
    try { picked = (await A.pick_image()) || ""; } catch (e) { return; }
    if (!picked) return; // 用户取消
    await insertImageData(ta, picked);
  }

  // 内容变更统一出口（命令类）：快照撤消 → 写回 → 编辑模式同步 textarea → 重渲染
  function applyDocContent(tab, content, label) {
    pushUndo(tab, label);
    tab.doc.content = content;
    if (state.editMode && state.doc === tab.doc) $("editor").value = content;
    if (state.doc === tab.doc) renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
    renderTabs();
  }

  // 相对路径图片引用（排除 data:/http/file/mdr-media/#）
  const IMG_REF_SRC = "!\\[([^\\]]*)\\]\\(\\s*([^)\\s]+)(?:\\s+\"[^\"]*\")?\\s*\\)";
  function relImageRefs(content) {
    const re = new RegExp(IMG_REF_SRC, "g");
    const out = [];
    let m;
    while ((m = re.exec(content || "")) !== null) {
      const src = m[2];
      if (/^(data:|https?:|file:|mdr-media:|#)/i.test(src)) continue;
      out.push(src);
    }
    return [...new Set(out)];
  }

  // 把缺失图片改写为可用路径：文档目录内 → 相对路径；目录外 → 复制进文档目录后相对引用
  async function rewriteImageRefs(doc, map) {
    const A = api();
    const dirNorm = doc.dir.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
    const repl = {};
    for (const src of Object.keys(map)) {
      const p = map[src].replace(/\\/g, "/");
      if (p.toLowerCase().startsWith(dirNorm.toLowerCase())) {
        repl[src] = p.slice(dirNorm.length);
        continue;
      }
      const base = p.split("/").pop().replace(/\.[^.]+$/, "");
      let dataUrl = "";
      try { dataUrl = (await A.read_image_abs(map[src])) || ""; } catch (e) {}
      if (!dataUrl) continue;
      let fname = "";
      try { fname = (await A.write_asset(doc.dir, base, dataUrl)) || ""; } catch (e) {}
      if (fname) repl[src] = fname;
    }
    if (!Object.keys(repl).length) return "";
    const re = new RegExp(IMG_REF_SRC, "g");
    return String(doc.content || "").replace(re, (full, alt, src) => (repl[src] ? "![" + alt + "](" + repl[src] + ")" : full));
  }

  // 打开文档后自动修复：相对图片缺失时，在当前目录树与最近记录里的旧目录中按文件名找回；
  // 找到即复制到文档目录并改写相对路径（图片跟着文档走）。每个文档只尝试一次。
  async function repairMissingImages(doc) {
    const A = api();
    if (!A || !A.file_exists || !A.find_files || !doc || !doc.dir || doc._repairTried) return;
    doc._repairTried = true;
    const refs = relImageRefs(doc.content);
    if (!refs.length) return;
    const missing = [];
    for (const src of refs) {
      let p = src;
      try { p = decodeURIComponent(src); } catch (e) {}
      let ok = false;
      try { ok = await A.file_exists(doc.dir, p); } catch (e) {}
      if (!ok) missing.push(src);
    }
    if (!missing.length) return;
    // 候选目录：当前目录 + 最近记录中同名文档的旧目录（移动前的位置）
    const dirs = [doc.dir];
    const seen = new Set([doc.dir.toLowerCase()]);
    const name = String(doc.name || "").toLowerCase();
    for (const rp of (state.cfg.recent || [])) {
      const s = String(rp).replace(/\\/g, "/");
      const base = s.split("/").pop().toLowerCase();
      const d = s.replace(/\/[^/]+$/, "");
      if (base === name && d && !seen.has(d.toLowerCase())) {
        seen.add(d.toLowerCase());
        dirs.push(d);
      }
      if (dirs.length >= 4) break;
    }
    const map = {};
    for (const src of missing) {
      const base = src.replace(/\\/g, "/").split("/").pop();
      let found = "";
      for (const d of dirs) {
        let hits = [];
        try { hits = (await A.find_files(d, base, 3)) || []; } catch (e) {}
        if (hits.length === 1) { found = hits[0]; break; }
        if (hits.length > 1) break; // 同名多处：不猜
      }
      if (found) map[src] = found;
    }
    const n = Object.keys(map).length;
    if (!n) {
      toast(missing.length + " 张图片找不到；可用 编辑 → 修复图片路径… 指定图片文件夹");
      return;
    }
    const out = await rewriteImageRefs(doc, map);
    if (!out) { toast("图片找到但无法复制到文档目录（目录只读？）"); return; }
    const tab = state.tabs.find((t) => t.doc === doc);
    if (tab) applyDocContent(tab, out, "修复图片路径");
    toast("已修复 " + n + " 张图片路径（图片已复制到文档所在文件夹）" + (missing.length > n ? "，" + (missing.length - n) + " 张未找到" : ""));
  }

  // 手动修复：选图片所在文件夹，按文件名找回缺失图片并改写引用
  async function repairImagesManual() {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("没有打开的文档"); return; }
    const A = api();
    if (!A || !A.pick_folder || !A.file_exists || !A.find_files) { toast("当前环境不支持"); return; }
    const doc = tab.doc;
    if (!doc.dir) { toast("请先保存文档再修复图片路径"); return; }
    const refs = relImageRefs(doc.content);
    if (!refs.length) { toast("文档里没有本地图片引用"); return; }
    const missing = [];
    for (const src of refs) {
      let p = src;
      try { p = decodeURIComponent(src); } catch (e) {}
      let ok = false;
      try { ok = await A.file_exists(doc.dir, p); } catch (e) {}
      if (!ok) missing.push(src);
    }
    if (!missing.length) { toast("所有图片都能找到，无需修复"); return; }
    let folder = "";
    try { folder = (await A.pick_folder()) || ""; } catch (e) { return; }
    if (!folder) return;
    const map = {};
    for (const src of missing) {
      const base = src.replace(/\\/g, "/").split("/").pop();
      let hits = [];
      try { hits = (await A.find_files(folder, base, 6)) || []; } catch (e) {}
      if (hits.length === 1) map[src] = hits[0];
    }
    const n = Object.keys(map).length;
    if (!n) { toast("在所选文件夹里没找到这些图片"); return; }
    const out = await rewriteImageRefs(doc, map);
    if (!out) { toast("图片读取失败"); return; }
    applyDocContent(tab, out, "修复图片路径");
    toast("已修复 " + n + " 张图片路径" + (missing.length > n ? "，" + (missing.length - n) + " 张未找到" : ""));
  }

  // 把正文里的本地图片引用改写为嵌入媒体（原图入 doc._media，文末媒体块）
  async function embedImages() {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("没有打开的文档"); return; }
    const A = api();
    if (!A || !A.read_image_abs) { toast("当前环境不支持嵌入图片"); return; }
    const content = tab.doc.content || "";
    const dir = (tab.doc.dir || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const re = /!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
    const refs = [];
    let m;
    while ((m = re.exec(content)) !== null) {
      const src = m[2];
      if (/^(data:|https?:|file:|mdr-media:|#)/i.test(src)) continue;
      refs.push({ alt: m[1], src });
    }
    if (!refs.length) { toast("没有可嵌入的本地图片引用"); return; }
    const uniq = [...new Set(refs.map((r) => r.src))];
    const ok = await confirmDialog("嵌入图片", "将把 " + uniq.length + " 张本地图片写入文档（文件会变大，原图随文档保存）。继续吗？", "嵌入");
    if (!ok) return;
    const media = tab.doc._media || (tab.doc._media = {});
    const map = {};
    let failed = 0, totalBytes = 0;
    for (const src of uniq) {
      let p = src;
      try { p = decodeURIComponent(src); } catch (e) {}
      const abs = /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\\\")
        ? p
        : (dir ? dir + "/" + p : p);
      let dataUrl = "";
      try { dataUrl = (await A.read_image_abs(abs)) || ""; } catch (e) { dataUrl = ""; }
      const mm = dataUrl.match(/^data:([^;]+);base64,([\s\S]*)$/);
      if (!mm) { failed++; continue; }
      const id = mediaHash(mm[2]);
      if (!media[id]) media[id] = { mime: mm[1], data: mm[2] };
      map[src] = id;
      totalBytes += Math.round((mm[2].length * 3) / 4);
    }
    const n = Object.keys(map).length;
    if (!n) { toast("图片读取失败" + (failed ? "（" + failed + " 张）" : "")); return; }
    const out = content.replace(re, (full, alt, src) => (map[src] ? "![" + alt + "](mdr-media://" + map[src] + ")" : full));
    applyDocContent(tab, out, "嵌入图片");
    toast("已嵌入 " + n + " 张图片（约 " + Math.max(1, Math.round(totalBytes / 1024)) + " KB）" + (failed ? "，" + failed + " 张失败" : ""));
  }

  // 把嵌入媒体写回文档目录并改回路径引用（反向迁移）
  async function extractImages() {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("没有打开的文档"); return; }
    const A = api();
    if (!A || !A.write_asset) { toast("当前环境不支持提取图片"); return; }
    const media = tab.doc._media || {};
    const ids = Object.keys(media);
    if (!ids.length) { toast("文档内没有嵌入图片"); return; }
    const dir = tab.doc.dir || "";
    if (!dir) { toast("请先保存文档，再提取图片"); return; }
    const ok = await confirmDialog("提取图片", "将把 " + ids.length + " 张嵌入图片写回文档目录，并把引用改回文件路径。继续吗？", "提取");
    if (!ok) return;
    const base = (tab.doc.name || "image").replace(/\.(md|markdown|txt)$/i, "");
    const map = {};
    let failed = 0;
    for (const id of ids) {
      const it = media[id];
      try {
        const rel = await A.write_asset(dir, base + "-" + id.slice(0, 6), "data:" + it.mime + ";base64," + it.data);
        if (rel) map[id] = rel; else failed++;
      } catch (e) { failed++; }
    }
    const n = Object.keys(map).length;
    if (!n) { toast("图片写入失败"); return; }
    const out = (tab.doc.content || "").replace(/!\[([^\]]*)\]\(\s*mdr-media:\/\/([0-9a-f]+)\s*\)/g,
      (full, alt, id) => (map[id] ? "![" + alt + "](" + map[id] + ")" : full));
    for (const id of Object.keys(map)) delete media[id];
    if (!Object.keys(media).length) tab.doc._media = null;
    applyDocContent(tab, out, "提取图片");
    toast("已提取 " + n + " 张图片到文档目录" + (failed ? "，" + failed + " 张失败" : ""));
  }

  // 光标处插入文本（表格模板等）
  function taInsert(ta, text) {
    const s = ta.selectionStart, e = ta.selectionEnd, val = ta.value;
    ta.value = val.slice(0, s) + text + val.slice(e);
    ta.setSelectionRange(s + text.length, s + text.length);
  }

  function applyFmt(taId, action) {
    const ta = typeof taId === "string" ? $(taId) : taId;
    if (!ta || ta.hidden) return;
    switch (action) {
      case "bold": taWrapSel(ta, "**", "加粗文本"); break;
      case "italic": taWrapSel(ta, "*", "斜体文本"); break;
      case "strike": taWrapSel(ta, "~~", "删除文本"); break;
      case "code": taWrapSel(ta, "`", "代码"); break;
      case "h2": case "quote": case "ul": case "ol": taLinePrefix(ta, action); break;
      case "link": taLink(ta); break;
      case "center": taCenter(ta); break;
      case "codeblock": taCodeBlock(ta); break;
      case "table": taInsert(ta, FMT_TABLE); break;
      case "image": taImage(ta); return; // 异步，内部自行派发 input
      default: return;
    }
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
  }

  function buildFmtBar(container, taId) {
    if (!container) return;
    container.innerHTML = "";
    for (const item of FMT_ACTIONS) {
      if (item.sep) {
        const sp = document.createElement("span");
        sp.className = "fmt-sep";
        container.appendChild(sp);
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "fmt-btn";
      b.innerHTML = item.label;
      b.title = item.title;
      b.dataset.fmt = item.id;
      b.addEventListener("click", () => applyFmt(taId, item.id));
      container.appendChild(b);
    }
  }

  /* ---------------- export DOCX（v1.7.0） ---------------- */
  // 遍历渲染后的 DOM 生成块级模型（内联 runs + 列表 + 表格 + 图片路径），
  // Rust 侧按模型生成 .docx。mermaid 图优先用浏览器 canvas 栅格化成 PNG
  // （与屏幕渲染同引擎，样式保真；resvg 不解析 SVG 内部 <style>，会丢填充色）。
  // mermaid/mini 的 SVG 不带内部 <style>，颜色全靠页面 CSS 按类注入；
  // 一旦序列化成独立 SVG（canvas img / resvg），页面样式失效 → 默认填充黑。
  // 因此把每个元素的计算样式内联为 style 属性，使 SVG 自包含。
  const MMD_STYLE_PROPS = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "fill-opacity", "stroke-opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "letter-spacing"];
  function inlineSvgStyles(srcEl, clone) {
    const srcNodes = srcEl.querySelectorAll("*");
    const dstNodes = clone.querySelectorAll("*");
    for (let i = 0; i < srcNodes.length && i < dstNodes.length; i++) {
      const cs = window.getComputedStyle(srcNodes[i]);
      let css = "";
      for (const p of MMD_STYLE_PROPS) {
        const v = cs.getPropertyValue(p);
        if (v) css += p + ":" + v + ";";
      }
      if (css) dstNodes[i].setAttribute("style", css);
    }
  }
  // 把 SVG 画到 canvas：htmlLabels:false 时无 foreignObject，canvas 不会被污染。
  // scale 2x 保证清晰度，宽上限 2400px。失败返回 null（调用方回退 resvg/源码）。
  function rasterizeMermaidSvg(svgEl) {
    return new Promise((resolve) => {
      try {
        const clone = svgEl.cloneNode(true);
        clone.removeAttribute("style");
        inlineSvgStyles(svgEl, clone);
        const vb = (svgEl.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
        let w = 0, h = 0;
        if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
          w = Math.round(vb[2]); h = Math.round(vb[3]);
        } else {
          w = Math.round(parseFloat(svgEl.getAttribute("width")) || 0);
          h = Math.round(parseFloat(svgEl.getAttribute("height")) || 0);
        }
        if (!(w > 0 && h > 0)) { resolve(null); return; }
        const scale = Math.min(2, 2400 / w);
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        clone.setAttribute("width", String(w));
        clone.setAttribute("height", String(h));
        const xml = new XMLSerializer().serializeToString(clone);
        const img = new Image();
        img.onload = () => {
          try {
            const cv = document.createElement("canvas");
            cv.width = cw; cv.height = ch;
            const ctx = cv.getContext("2d");
            // 底色取容器向上第一个非透明背景（暗色主题导出深底图，浅色导出白底）
            let bg = "";
            let n = svgEl.closest(".mermaid-svg");
            while (n && n !== document.documentElement) {
              const c = window.getComputedStyle(n).backgroundColor;
              if (c && c !== "transparent" && !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(c)) { bg = c; break; }
              n = n.parentElement;
            }
            if (!bg) bg = window.getComputedStyle(document.body).backgroundColor || "#ffffff";
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            resolve({ png: cv.toDataURL("image/png"), w, h });
          } catch (e) { resolve(null); }
        };
        img.onerror = () => resolve(null);
        img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(xml)));
      } catch (e) { resolve(null); }
    });
  }
  function walkInline(node, runs, ctx) {
    if (node.nodeType === 3) {
      if (node.nodeValue) runs.push({ text: node.nodeValue, bold: ctx.bold, italic: ctx.italic, strike: ctx.strike, code: ctx.code });
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (tag === "br") { runs.push({ br: true }); return; }
    if (tag === "img") {
      const src = node.src || "";
      const use = /^data:image\//.test(src) ? src : (node.getAttribute("data-src") || src);
      runs.push({ img: use, w: node.naturalWidth || 400, h: node.naturalHeight || 300 });
      return;
    }
    if (tag === "a") {
      const tmp = [];
      for (const ch of node.childNodes) walkInline(ch, tmp, ctx);
      const href = node.getAttribute("href") || "";
      for (const r of tmp) r.href = href;
      runs.push(...tmp);
      return;
    }
    const inner = { ...ctx };
    if (tag === "strong" || tag === "b") inner.bold = true;
    if (tag === "em" || tag === "i") inner.italic = true;
    if (tag === "del" || tag === "s") inner.strike = true;
    if (tag === "code") inner.code = true;
    for (const ch of node.childNodes) walkInline(ch, runs, inner);
  }

  function walkList(listEl, out, ctx, ordered, level) {
    for (const li of listEl.children) {
      if (li.tagName.toLowerCase() !== "li") continue;
      const runs = [];
      const cb = li.querySelector('input[type="checkbox"]');
      if (cb) runs.push({ text: cb.checked ? "☑ " : "☐ ", bold: ctx.bold });
      for (const ch of li.childNodes) {
        if (ch.nodeType === 1) {
          const ct = ch.tagName.toLowerCase();
          if (ct === "ul" || ct === "ol") { walkList(ch, out, ctx, ct === "ol", level + 1); continue; }
          if (ct === "input") continue; // 任务复选框已转为前缀符号
          if (ct === "p") { for (const c2 of ch.childNodes) walkInline(c2, runs, ctx); continue; }
        }
        walkInline(ch, runs, ctx);
      }
      out.push({ t: "li", ordered, level, runs });
    }
  }

  function walkBlocks(container, out, ctx, mmdPngMap) {
    for (const el of container.children) {
      const tag = el.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        const runs = [];
        walkInline(el, runs, {});
        const al = (el.getAttribute("align") || "").toLowerCase();
        out.push({ t: "h", level: +tag[1], runs, align: al === "center" || ctx.center ? "center" : undefined });
      } else if (tag === "p") {
        const runs = [];
        walkInline(el, runs, {});
        out.push({ t: "p", runs, align: ctx.center ? "center" : undefined });
      } else if (tag === "ul" || tag === "ol") {
        walkList(el, out, ctx, tag === "ol", 0);
      } else if (tag === "blockquote") {
        for (const q of el.children) {
          const qt = q.tagName.toLowerCase();
          if (qt === "p") {
            const runs = [];
            walkInline(q, runs, { italic: true });
            out.push({ t: "quote", runs });
          } else if (qt === "ul" || qt === "ol") {
            walkList(q, out, ctx, qt === "ol", 0);
          }
        }
      } else if (el.classList.contains("mermaid-block")) {
        const srcEl = el.querySelector(".mermaid-src code") || el.querySelector(".mermaid-src") || el.querySelector("code");
        const text = srcEl ? srcEl.textContent.replace(/\n$/, "") : "";
        const svgEl = el.querySelector(".mermaid-svg svg");
        // 优先：doExportDocx 预栅格化的 canvas PNG（样式保真）
        const pre = svgEl && mmdPngMap ? mmdPngMap.get(svgEl) : null;
        if (pre && pre.png) {
          out.push({ t: "mermaid", text, img: pre.png, w: pre.w, h: pre.h });
        } else if (svgEl) {
          // 回退：序列化 SVG 交给 Rust resvg（同样内联计算样式，避免丢色）
          const clone = svgEl.cloneNode(true);
          clone.removeAttribute("style");
          inlineSvgStyles(svgEl, clone);
          const vb = (svgEl.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
          let w = 0, h = 0;
          if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
            w = Math.round(vb[2]); h = Math.round(vb[3]);
            clone.setAttribute("width", String(w));
            clone.setAttribute("height", String(h));
          }
          out.push({ t: "mermaid", text, svg: clone.outerHTML, w, h });
        } else if (text) {
          out.push({ t: "code", text });
        }
      } else if (tag === "pre" || el.classList.contains("code-block")) {
        const codeEl = el.querySelector("code");
        out.push({ t: "code", text: (codeEl || el).textContent.replace(/\n$/, "") });
      } else if (tag === "table") {
        const rows = [];
        for (const tr of el.querySelectorAll("tr")) {
          const cells = [];
          for (const cell of tr.children) {
            const runs = [];
            walkInline(cell, runs, { bold: cell.tagName.toLowerCase() === "th" });
            cells.push({ runs, header: cell.tagName.toLowerCase() === "th" });
          }
          rows.push(cells);
        }
        out.push({ t: "table", rows });
      } else if (tag === "hr") {
        out.push({ t: "hr" });
      } else if (el.classList.contains("md-center")) {
        walkBlocks(el, out, { ...ctx, center: true }, mmdPngMap);
      } else if (tag === "center") {
        // 原生 HTML <center>（表题/图题）：纯文本→居中段落；包裹块级→递归继承居中
        if (!el.children.length) {
          const runs = [];
          for (const ch of el.childNodes) walkInline(ch, runs, ctx);
          if (runs.length) out.push({ t: "p", runs, align: "center" });
        } else {
          walkBlocks(el, out, { ...ctx, center: true }, mmdPngMap);
        }
      } else if (tag === "div") {
        walkBlocks(el, out, ctx, mmdPngMap); // 未知容器（脚注定义等）递归兜底
      }
    }
  }

  function buildDocxModel(mmdPngMap) {
    const body = $("content").querySelector(".markdown-body") || $("content");
    const blocks = [];
    walkBlocks(body, blocks, {}, mmdPngMap);
    return { blocks };
  }

  async function doExportDocx() {
    const tab = currentTab();
    if (!tab || !tab.doc) { toast("先打开或新建一个文件"); return; }
    const A = api();
    if (!A || !A.export_docx) { toast("浏览器模式不支持导出 DOCX"); return; }
    if (state.trackSession) closeTrackSession(true); // 导出前先提交追踪会话
    const wasSeg = !!segState;
    if (segState) await loadAllSegments(); // 分段模式：先展开全文（导出需要完整 DOM）
    renderAllPendingMath(); // 懒渲染公式落地，行内公式按屏幕文本导出
    const base = (tab.doc.name || "document").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
    toast("正在生成 DOCX…");
    try {
      // 等待 mermaid 异步渲染完成（最多 3s）：已标记 data-done 但既无 SVG、
      // 也未显示回退源码的块仍在渲染中。后台标签的定时器会被节流，
      // 不等待的话导出拿到的是没有 SVG 的模型，图全部回退成源码。
      const mmdDeadline = Date.now() + 3000;
      for (;;) {
        const pending = [...$("content").querySelectorAll(".mermaid-block[data-done]")].filter((b) => {
          if (b.querySelector(".mermaid-svg")) return false;
          const src = b.querySelector(".mermaid-src");
          return src && src.hidden;
        });
        const fresh = $("content").querySelectorAll(".mermaid-block:not([data-done])").length;
        if (!pending.length && !fresh) break;
        if (Date.now() >= mmdDeadline) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      // 懒加载图片先强制解码，保证导出时能读到真实尺寸。decode() 对视口外的
      // loading=lazy 图片可能永不决（等待 intersection），必须加超时竞速，
      // 否则导出会静默挂死（无对话框、无报错）。
      const imgs = [...$("content").querySelectorAll("img")];
      if (imgs.some((im) => !im.complete || !im.naturalWidth)) {
        imgs.forEach((im) => { im.loading = "eager"; });
        await Promise.race([
          Promise.all(imgs.map((im) => im.decode().catch(() => {}))),
          new Promise((r) => setTimeout(r, 1500)),
        ]);
      }
      // mermaid 图预栅格化：用浏览器 canvas 把每张渲染好的 SVG 画成 PNG
      // （与屏幕同引擎，样式保真）。失败的图留在模型里走 Rust resvg 回退。
      const mmdPngMap = new Map();
      const mmdSvgs = [...$("content").querySelectorAll(".mermaid-block .mermaid-svg svg")];
      for (const sv of mmdSvgs) {
        const r = await rasterizeMermaidSvg(sv);
        if (r) mmdPngMap.set(sv, r);
      }
      const res = await A.export_docx(base + ".docx", JSON.stringify(buildDocxModel(mmdPngMap)));
      if (res && res.ok) toast("已导出 DOCX");
      else if (res && res.error === "canceled") { /* 用户取消，不打扰 */ }
      else toast("导出失败：" + ((res && res.error) || "未知错误"));
    } catch (e) {
      toast("导出失败：" + (e && e.message ? e.message : e));
    } finally {
      if (wasSeg && segState) { segState.hold = false; updateSegmentWindow(true); } // 恢复滑动窗口
    }
  }

  /* ---------------- print / export PDF ---------------- */
  // window.print() 走 Edge 打印对话框，页眉页脚（日期/标题/URL/页码）默认
  // 开启且无法编程关闭；改为经 Python 侧 WebView2 原生 PrintToPdfAsync：
  // A4、无页眉页脚、保留背景，成功后自动打开 PDF。
  async function doPrint() {
    if (state.trackSession) closeTrackSession(true); // 打印前先提交追踪会话
    const wasSeg = !!segState;
    if (segState) await loadAllSegments(); // 分段模式：先展开全文（打印需要完整 DOM）
    renderAllPendingMath(); // 懒渲染公式必须全部落地，否则 PDF 里是 TeX 源码
    const A = api();
    try {
      if (A && A.print_to_pdf) {
        const tab = currentTab();
        if (!tab || !tab.doc) { toast("先打开或新建一个文件"); return; }
        const base = (tab.doc.name || "document").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
        toast("正在生成 PDF…");
        try {
          const res = await A.print_to_pdf(base + ".pdf");
          if (res && res.ok) toast("已导出 PDF（A4）");
          else if (res && res.error === "canceled") { /* 用户取消，不打扰 */ }
          else toast("导出失败：" + ((res && res.error) || "未知错误"));
        } catch (e) {
          toast("导出失败：" + (e && e.message ? e.message : e));
        }
        return;
      }
      window.print(); // 纯浏览器模式兜底
    } finally {
      if (wasSeg && segState) { segState.hold = false; updateSegmentWindow(true); } // 恢复滑动窗口
    }
  }

  /* ---------------- quit ---------------- */
  // window.close() 被 WebView2 脚本策略阻止，退出必须经 Python 侧销毁窗口。
  function quitNow() {
    const A = api();
    if (A && A.quit_app) { try { A.quit_app(); return; } catch (e) {} }
    window.close();
  }

  function confirmQuit() {
    const dirtyCount = state.tabs.filter(isDirty).length;
    if (!dirtyCount) { quitNow(); return; }
    const modal = $("quitModal");
    if (!modal) { quitNow(); return; }
    $("quitModalMsg").textContent = `有 ${dirtyCount} 个标签页未保存，退出将丢失修改。确定退出吗？`;
    modal.hidden = false;
  }

  function bindQuitModal() {
    const modal = $("quitModal");
    if (!modal) return;
    $("quitCancel").addEventListener("click", () => { modal.hidden = true; });
    $("quitConfirm").addEventListener("click", () => { modal.hidden = true; quitNow(); });
  }

  /* ---------------- find & replace ---------------- */
  function findBarEl() { return $("findBar"); }

  function openFind(withReplace) {
    if (state.editMode) exitEditMode();
    const bar = findBarEl();
    if (!bar) return;
    bar.hidden = false;
    $("replaceRow").hidden = !withReplace;
    state.find.visible = true;
    state.find.replaceVisible = !!withReplace;
    $("findInput").focus();
    $("findInput").select();
    if ($("findInput").value) doFind($("findInput").value);
  }

  function openReplace() { openFind(true); }

  function closeFind() {
    const bar = findBarEl();
    if (bar) bar.hidden = true;
    state.find.visible = false;
    clearFindMarks();
  }

  // 收回由查找展开的 mermaid 源码（仅"渲染成功而隐藏"的块；fallback 可见的源码不受影响）
  function collapseFindReveals() {
    document.querySelectorAll("#content .mermaid-src[data-find-reveal]").forEach((el) => {
      delete el.dataset.findReveal;
      el.hidden = true;
    });
  }

  function clearFindMarks() {
    collapseFindReveals();
    document.querySelectorAll("#content mark.find-hl").forEach((m) => {
      const p = m.parentNode;
      if (!p) return;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    });
    state.find.matches = [];
    state.find.idx = -1;
    updateFindCount();
  }

  function updateFindCount() {
    const f = state.find;
    $("findCount").textContent = f.matches.length
      ? `${f.idx + 1}/${f.matches.length}`
      : (f.q ? "0 结果" : "0/0");
  }

  function highlightCurrentFind() {
    const f = state.find;
    collapseFindReveals(); // 先收回上一轮展开的 mermaid 源码，再按当前命中决定是否展开
    f.matches.forEach((m) => { if (m.mark) m.mark.classList.remove("find-hl-current"); });
    if (f.idx >= 0 && f.matches[f.idx] && f.matches[f.idx].mark) {
      const m = f.matches[f.idx].mark;
      // 命中在隐藏的 mermaid 源码里 → 临时展开（有 SVG 的块才会隐藏），再滚动定位
      const src = m.closest(".mermaid-src");
      if (src && src.hidden && src.parentElement.querySelector(".mermaid-svg")) {
        src.dataset.findReveal = "1";
        src.hidden = false;
      }
      m.classList.add("find-hl-current");
      m.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    updateFindCount();
  }

  function doFind(q) {
    clearFindMarks();
    state.find.q = q;
    if (!q) { updateFindCount(); return; }
    if (segState) { doFindSegmented(q); return; }
    renderAllPendingMath(); // 懒渲染公式先落地，保证按可见文本检索
    const content = $("content");
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const v = n.nodeValue;
        if (!v || !v.trim()) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        // mermaid 源码参与检索（用户要求）；跳转命中时由 highlightCurrentFind
        // 临时展开源码保证可见。其余隐藏文本（复制按钮/script 等）与 SVG 内部
        // 文字（源码的视觉重复）不计入
        if (p.closest("[hidden]:not(.mermaid-src), .mermaid-svg, .code-copy, script, style, template, noscript")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    const ql = q.toLowerCase();
    const matches = [];
    for (const node of textNodes) {
      const lower = node.nodeValue.toLowerCase();
      let i = 0;
      while ((i = lower.indexOf(ql, i)) !== -1) {
        matches.push({ node, start: i, end: i + q.length, mark: null });
        i += q.length;
      }
    }
    // wrap marks, grouped per text node (forward, no overlap)
    const byNode = new Map();
    matches.forEach((m) => {
      if (!byNode.has(m.node)) byNode.set(m.node, []);
      byNode.get(m.node).push(m);
    });
    for (const [node, ms] of byNode) {
      const text = node.nodeValue;
      const frag = document.createDocumentFragment();
      let pos = 0;
      for (const m of ms) {
        if (m.start < pos) continue;
        if (m.start > pos) frag.appendChild(document.createTextNode(text.slice(pos, m.start)));
        const mark = document.createElement("mark");
        mark.className = "find-hl";
        mark.textContent = text.slice(m.start, m.end);
        m.mark = mark;
        frag.appendChild(mark);
        pos = m.end;
      }
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    }
    state.find.matches = matches;
    state.find.idx = matches.length ? 0 : -1;
    highlightCurrentFind();
  }

  // 分段模式查找：源文本计数（与替换的源串口径一致），命中行 → 加载对应段
  // → 段内 DOM 标记并滚动定位。未加载段不参与 DOM，但计数仍完整。
  function doFindSegmented(q) {
    const st = segState;
    const src = String(st.doc.content || "");
    const lower = src.toLowerCase(), ql = q.toLowerCase();
    const matches = [];
    let pos = 0, line = 0, last = 0;
    while ((pos = lower.indexOf(ql, pos)) !== -1) {
      for (let k = last; k < pos; k++) if (src.charCodeAt(k) === 10) line++;
      last = pos;
      matches.push({ line, mark: null });
      pos += ql.length;
    }
    state.find.matches = matches;
    state.find.idx = matches.length ? 0 : -1;
    highlightCurrentFindSegmented();
  }

  function highlightCurrentFindSegmented() {
    const st = segState;
    const f = state.find;
    if (!st) return;
    // 清除旧标记（全文档，含已卸载段——卸载时 innerHTML 清空，标记随段消失）
    document.querySelectorAll("#content mark.find-hl").forEach((m) => {
      const p = m.parentNode;
      if (!p) return;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    });
    f.matches.forEach((m) => { m.mark = null; });
    if (f.idx < 0 || !f.matches[f.idx]) { updateFindCount(); return; }
    const m = f.matches[f.idx];
    const si = segmentForLine(m.line);
    loadSegment(si);
    const w = st.wrappers[si];
    const ql = f.q.toLowerCase();
    const walker = document.createTreeWalker(w, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const v = n.nodeValue;
        if (!v || !v.trim()) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest("[hidden]:not(.mermaid-src), .mermaid-svg, .code-copy, script, style, template, noscript")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const segMatches = [];
    for (const node of nodes) {
      const lower = node.nodeValue.toLowerCase();
      let i = 0;
      while ((i = lower.indexOf(ql, i)) !== -1) {
        segMatches.push({ node, start: i, end: i + f.q.length, mark: null });
        i += f.q.length;
      }
    }
    const byNode = new Map();
    segMatches.forEach((mm) => {
      if (!byNode.has(mm.node)) byNode.set(mm.node, []);
      byNode.get(mm.node).push(mm);
    });
    for (const [node, ms] of byNode) {
      const text = node.nodeValue;
      const frag = document.createDocumentFragment();
      let p = 0;
      for (const mm of ms) {
        if (mm.start < p) continue;
        if (mm.start > p) frag.appendChild(document.createTextNode(text.slice(p, mm.start)));
        const mark = document.createElement("mark");
        mark.className = "find-hl";
        mark.textContent = text.slice(mm.start, mm.end);
        mm.mark = mark;
        frag.appendChild(mark);
        p = mm.end;
      }
      if (p < text.length) frag.appendChild(document.createTextNode(text.slice(p)));
      node.parentNode.replaceChild(frag, node);
    }
    // 当前命中：段内第一个位于目标行及之后的标记（行内多处命中按行号就近）
    let target = null;
    for (const mm of segMatches) {
      const block = mm.mark.closest("[data-src-line]");
      const ln = block ? Number(block.dataset.srcLine) : 0;
      if (ln >= m.line) { target = mm.mark; break; }
    }
    if (!target && segMatches.length) target = segMatches[0].mark;
    if (target) {
      m.mark = target;
      target.classList.add("find-hl-current");
      target.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    updateFindCount();
  }

  function findStep(dir) {
    // 输入防抖（200ms）未触发时先按当前输入重查，避免 Enter/按钮用到上一轮结果
    const q = $("findInput").value.trim();
    if (q !== state.find.q) doFind(q);
    const f = state.find;
    if (!f.matches.length) { updateFindCount(); return; }
    // 正文重渲染（主题切换/异步图渲染等）会使旧 mark 脱离文档——重建后再跳
    if (!segState && f.matches.some((m) => m.mark && !m.mark.isConnected)) doFind(f.q);
    f.idx = (f.idx + dir + f.matches.length) % f.matches.length;
    if (segState) highlightCurrentFindSegmented(); else highlightCurrentFind();
  }

  function replaceNthInSource(src, q, r, nth) {
    // mermaid 源码已参与 DOM 检索（doFind 不再排除 .mermaid-src），
    // 源串直接计数即可与当前高亮对齐
    const lower = String(src).toLowerCase(), ql = q.toLowerCase();
    let idx = -1, count = 0;
    while ((idx = lower.indexOf(ql, idx + 1)) !== -1) {
      if (count === nth) return src.slice(0, idx) + r + src.slice(idx + q.length);
      count++;
    }
    return null;
  }

  function replaceAllInSource(src, q, r) {
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    let n = 0;
    const out = src.replace(re, () => { n++; return r; });
    return { out, n };
  }

  function replaceOne() {
    const tab = currentTab();
    const q = $("findInput").value;
    if (!tab || !tab.doc || !q) return;
    const f = state.find;
    if (!f.matches.length) { toast("无匹配"); return; }
    const r = $("replaceInput").value;
    const next = replaceNthInSource(tab.doc.content, q, r, f.idx);
    if (next == null) { toast("替换失败"); return; }
    pushUndo(tab, "替换");
    tab.doc.content = next;
    renderTabs();
    renderDocIntoPage(tab.doc, { resetScroll: false });
    toast("已替换 1 处");
  }

  function replaceAll() {
    const tab = currentTab();
    const q = $("findInput").value;
    if (!tab || !tab.doc || !q) return;
    const r = $("replaceInput").value;
    const { out, n } = replaceAllInSource(tab.doc.content, q, r);
    if (!n) { toast("无匹配"); return; }
    pushUndo(tab, "全部替换");
    tab.doc.content = out;
    renderTabs();
    renderDocIntoPage(tab.doc, { resetScroll: false });
    toast(`已替换 ${n} 处`);
  }

  /* ---------------- 撤消（Ctrl+Z，最多 UNDO_MAX 步） ---------------- */
  // 内容级撤消：任何改动 tab.doc.content 的操作前先 pushUndo 快照（按 tabId 定位，
  // 未命名临时文档同样可撤消）。800ms 内同标签的连续变更合并为一步
  // （编辑器逐键输入不刷爆栈，停顿即分步）。
  function pushUndo(tab, label) {
    if (!tab || !tab.doc) return;
    const now = Date.now();
    const last = state.undo[state.undo.length - 1];
    if (last && last.tabId === tab.id && now - last.at < 800) {
      last.at = now; // 合并进当前步：保留更早的「改动前」快照
      return;
    }
    state.undo.push({ tabId: tab.id, content: tab.doc.content, label: label || "编辑", at: now });
    if (state.undo.length > UNDO_MAX) state.undo.shift();
  }

  // 追踪会话内撤消：只回退 trackText 的编辑，不动正文；栈空提示已到初始内容
  function performTrackUndo() {
    const s = state.trackSession;
    if (!s) return;
    const ta = $("trackText");
    while (s.undo.length) {
      const entry = s.undo.pop();
      if (entry.content === ta.value) continue; // 跳过与当前相同的快照
      ta.value = entry.content;
      s.prevValue = entry.content;
      ta.setSelectionRange(ta.value.length, ta.value.length);
      ta.focus();
      toast("已撤消：追踪编辑");
      return;
    }
    ta.focus();
    toast("已撤消到块初始内容");
  }

  function performUndo() {
    while (state.undo.length) {
      const entry = state.undo.pop();
      const tab = state.tabs.find((t) => t.id === entry.tabId);
      if (!tab || !tab.doc) continue; // 标签已关闭：跳过该步
      tab.doc.content = entry.content;
      if (tab.id !== state.activeTabId) {
        activateTab(tab.id); // 内部会按新内容渲染并同步编辑器
      } else {
        if (state.editMode) $("editor").value = entry.content;
        renderTabs();
        renderDocIntoPage(tab.doc, { resetScroll: false, scroll: $("reader").scrollTop });
      }
      toast("已撤消：" + entry.label);
      return;
    }
    toast("无可撤消的操作");
  }

  function bindFindBar() {
    const bar = findBarEl();
    if (!bar) return;
    let debounce = null;
    $("findInput").addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => doFind($("findInput").value.trim()), 200);
    });
    $("findInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
      else if (e.key === "Escape") { e.preventDefault(); closeFind(); }
    });
    $("replaceInput").addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); closeFind(); }
      else if (e.key === "Enter") { e.preventDefault(); replaceOne(); }
    });
    $("findPrev").addEventListener("click", () => findStep(-1));
    $("findNext").addEventListener("click", () => findStep(1));
    $("findClose").addEventListener("click", closeFind);
    $("findToggleReplace").addEventListener("click", () => {
      const row = $("replaceRow");
      row.hidden = !row.hidden;
      state.find.replaceVisible = !row.hidden;
      if (!row.hidden) $("replaceInput").focus();
    });
    $("replaceOne").addEventListener("click", replaceOne);
    $("replaceAll").addEventListener("click", replaceAll);
  }

  /* ---------------- mermaid zoom & pan ---------------- */
  function applyMermaidZoom(root) {
    root.querySelectorAll(".mermaid-block[data-zoom]").forEach((b) => {
      const svg = b.querySelector(".mermaid-svg svg");
      if (svg && MDRender.setMermaidSvgZoom) MDRender.setMermaidSvgZoom(svg, parseFloat(b.dataset.zoom || "1"));
    });
  }

  function bindMermaidControls(root) {
    root.querySelectorAll(".mermaid-block:not([data-zoom-bound])").forEach((block) => {
      block.setAttribute("data-zoom-bound", "1");
      const head = block.querySelector(".code-head");
      if (!head) return;
      const ctrl = document.createElement("span");
      ctrl.className = "mermaid-zoomctrl";
      ctrl.innerHTML =
        '<button class="mz-btn" data-act="out" title="缩小">−</button>' +
        '<input class="mz-pct" type="text" inputmode="numeric" spellcheck="false" value="100%" title="输入缩放百分比（40–400），回车确认">' +
        '<button class="mz-btn" data-act="in" title="放大">+</button>' +
        '<button class="mz-btn" data-act="reset" title="恢复原始大小">⟲</button>';
      head.appendChild(ctrl);

      const apply = () => {
        const k = parseFloat(block.dataset.zoom || "1");
        const svg = block.querySelector(".mermaid-svg svg");
        if (svg && MDRender.setMermaidSvgZoom) MDRender.setMermaidSvgZoom(svg, k);
        ctrl.querySelector(".mz-pct").value = Math.round(k * 100) + "%";
        const vp = block.querySelector(".mermaid-svg");
        if (vp) vp.classList.toggle("zoomed", k > 1.001);
      };

      // 手动输入百分比：回车或失焦提交，非法输入恢复当前值
      const pctInput = ctrl.querySelector(".mz-pct");
      const commitPct = () => {
        const v = parseInt(pctInput.value, 10);
        if (isFinite(v)) {
          const k = Math.min(4, Math.max(0.4, v / 100));
          block.dataset.zoom = String(k);
          apply();
        } else {
          apply(); // 恢复为当前缩放值
        }
      };
      pctInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commitPct(); pctInput.blur(); } // 提交幂等，blur 兜底
        else if (e.key === "Escape") { e.preventDefault(); apply(); pctInput.blur(); }
      });
      pctInput.addEventListener("focus", () => pctInput.select());
      pctInput.addEventListener("blur", commitPct);
      ctrl.addEventListener("click", (e) => {
        const btn = e.target.closest(".mz-btn");
        if (!btn) return;
        let k = parseFloat(block.dataset.zoom || "1");
        if (btn.dataset.act === "in") k = Math.min(4, k * 1.25);
        else if (btn.dataset.act === "out") k = Math.max(0.4, k / 1.25);
        else k = 1;
        block.dataset.zoom = String(k);
        apply();
      });

      const viewport = block.querySelector(".mermaid-svg");
      if (viewport) {
        let panning = false, sx = 0, sy = 0, sl = 0, st = 0;
        viewport.addEventListener("mousedown", (e) => {
          if (e.button !== 0) return;
          if (viewport.scrollWidth <= viewport.clientWidth &&
              viewport.scrollHeight <= viewport.clientHeight) return;
          panning = true;
          sx = e.clientX; sy = e.clientY;
          sl = viewport.scrollLeft; st = viewport.scrollTop;
          viewport.classList.add("panning");
          e.preventDefault();
        });
        window.addEventListener("mousemove", (e) => {
          if (!panning) return;
          viewport.scrollLeft = sl - (e.clientX - sx);
          viewport.scrollTop = st - (e.clientY - sy);
        });
        window.addEventListener("mouseup", () => {
          if (!panning) return;
          panning = false;
          viewport.classList.remove("panning");
        });
      }
      apply();
    });
  }

  /* ---------------- tab session ---------------- */
  let sessionTimer = null;
  function saveSessionDebounced() {
    clearTimeout(sessionTimer);
    sessionTimer = setTimeout(saveSession, 400);
  }
  function saveSession() {
    if (state.newWindowMode) return; // 拖出窗口与主窗口共用配置文件，不覆盖主窗口会话
    const paths = state.tabs.map((t) => (t.doc && t.doc.path) || "").filter(Boolean);
    saveConfig({ tabs: paths });
  }
  async function restoreSession() {
    const paths = (state.cfg.tabs || []).filter(Boolean).slice(0, 20);
    if (!paths.length) return;
    const A = api();
    if (!A) return;
    for (const p of paths) {
      try {
        const res = await A.open_path(p);
        if (res && res.kind === "doc") {
          const nd = normalizeDoc({ path: res.path, name: res.name, dir: res.dir, content: res.content });
          state.tabs.push({ id: state.nextTabId++, doc: nd, scroll: 0, savedContent: nd.content, confirmClose: false });
        }
      } catch (e) {}
    }
    if (!state.tabs.length) return;
    if (state.activeTabId == null) activateTab(state.tabs[0].id);
    else renderTabs();
  }

  function resolveImages(root, baseDir) {
    const A = api();
    if (!A) return;
    root.querySelectorAll("img[data-src]").forEach(async (img) => {
      const src = img.getAttribute("data-src");
      if (/^(data:|https?:|file:|mdr-media:)/i.test(src)) return;
      try {
        const data = await A.read_asset(baseDir, src);
        if (data) img.src = data;
      } catch (e) { /* leave as-is */ }
    });
  }

  function makeCodeCopyable(root) {
    root.querySelectorAll(".code-copy").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pre = document.getElementById(btn.getAttribute("data-code-id"));
        if (!pre) return;
        const text = pre.innerText;
        try {
          await navigator.clipboard.writeText(text);
        } catch (e) {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand("copy"); } catch (e2) {}
          ta.remove();
        }
        btn.textContent = "已复制";
        btn.classList.add("copied");
        setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("copied"); }, 1400);
      });
    });
  }

  function bindContentLinks(root) {
    root.querySelectorAll("a[data-mdlink]").forEach((a) => {
      a.addEventListener("click", (e) => {
        const href = a.getAttribute("href") || "";
        if (href.startsWith("#")) {
          e.preventDefault();
          const id = decodeURIComponent(href.slice(1));
          const target = document.getElementById(id);
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        e.preventDefault();
        if (/^(https?:|mailto:)/i.test(href)) {
          if (api()) api().open_external(href);
          else window.open(href, "_blank");
        } else if (state.doc) {
          const sep = state.doc.dir.includes("\\") ? "\\" : "/";
          const candidate = state.doc.dir + sep + decodeURIComponent(href.split("#")[0]);
          const A = api();
          if (!A) return;
          A.open_path(candidate).then((res) => {
            if (res && res.kind === "doc") {
              const target = { path: res.path, name: res.name, dir: res.dir, content: res.content };
              if (e.ctrlKey || e.metaKey) {
                openInTab(target);            // Ctrl+点击：新标签
              } else {
                const cur = currentTab();
                if (cur) activateTab(cur.id, target);   // 同标签页导航
                else openInTab(target);
              }
              toast("已打开 " + res.name);
            } else {
              toast("无法打开链接目标");
            }
          });
        }
      });
    });
  }

  function bindImageLightbox(root) {
    root.querySelectorAll("img").forEach((img) => {
      img.addEventListener("click", () => {
        if (!img.src) return;
        let lb = document.querySelector(".lightbox");
        if (!lb) {
          lb = document.createElement("div");
          lb.className = "lightbox";
          lb.innerHTML = '<img alt="">';
          lb.addEventListener("click", () => lb.classList.remove("show"));
          document.body.appendChild(lb);
        }
        lb.querySelector("img").src = img.src;
        lb.classList.add("show");
      });
    });
  }

  /* ---------------- TOC ---------------- */
  function buildToc(root) {
    const list = $("tocList");
    const heads = root.querySelectorAll("h1,h2,h3,h4,h5,h6");
    if (!heads.length) {
      list.innerHTML = '<div class="empty-hint">本文档暂无标题</div>';
      return;
    }
    list.innerHTML = "";
    heads.forEach((h) => {
      const item = document.createElement("div");
      item.className = "toc-item";
      item.dataset.level = h.tagName[1];
      item.textContent = h.textContent;
      item.title = h.textContent;
      item.addEventListener("click", () => {
        h.scrollIntoView({ behavior: "smooth", block: "start" });
        document.querySelectorAll(".toc-item.active").forEach((x) => x.classList.remove("active"));
        item.classList.add("active");
      });
      list.appendChild(item);
    });
  }

  function updateMeta(doc) {
    if (!doc) { $("docMeta").textContent = "—"; return; }
    const chars = (doc.content || "").length;
    const lines = (doc.content || "").split("\n").length;
    const readMin = Math.max(1, Math.round(chars / 400));
    $("docMeta").textContent = `${chars} 字符 · ${lines} 行 · 约 ${readMin} 分钟`;
  }

  /* ---------------- progress + active toc ---------------- */
  function updateProgress() {
    const reader = $("reader");
    const max = reader.scrollHeight - reader.clientHeight;
    const pct = max > 0 ? (reader.scrollTop / max) * 100 : 0;
    $("readProgress").style.width = pct.toFixed(2) + "%";
  }

  function updateActiveToc() {
    const reader = $("reader");
    const top = reader.getBoundingClientRect().top + 40;
    if (segState) {
      // 分段模式：DOM 里只有已加载段的标题，按 data-src-line 与 TOC 条目对齐
      let activeLine = -1;
      $("content").querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((h) => {
        if (h.getBoundingClientRect().top <= top) activeLine = Number(h.dataset.srcLine);
      });
      $("tocList").querySelectorAll(".toc-item").forEach((it) => {
        it.classList.toggle("active", Number(it.dataset.line) === activeLine);
      });
      return;
    }
    const heads = $("content").querySelectorAll("h1,h2,h3,h4,h5,h6");
    if (!heads.length) return;
    let activeIdx = -1;
    heads.forEach((h, i) => { if (h.getBoundingClientRect().top <= top) activeIdx = i; });
    const items = $("tocList").querySelectorAll(".toc-item");
    items.forEach((it, i) => it.classList.toggle("active", i === activeIdx));
  }

  /* ---------------- file tree ---------------- */
  function renderFolder(data) {
    state.folder = data;
    // 打开文件夹后自动切到「文件」页并展开侧栏（此前停在当前页签，列表看不到）
    toggleSidebar(true);
    switchTab("files");
    $("folderHead").hidden = false;
    $("folderName").textContent = data.name || data.folder;
    $("folderName").title = data.folder;
    const tree = $("fileTree");
    tree.innerHTML = "";
    if (!data.items || !data.items.length) {
      tree.innerHTML = '<div class="empty-hint">该文件夹内没有 Markdown 文件</div>';
      return;
    }
    data.items.forEach((item) => tree.appendChild(buildNode(item)));
    markActiveTree();
  }

  function buildNode(item) {
    const node = document.createElement("div");
    node.className = "node";
    const row = document.createElement("div");
    row.className = "node-row";
    row.dataset.path = item.path;

    if (item.type === "dir") {
      row.innerHTML =
        '<svg class="caret" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '<svg class="ico" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' +
        '<span class="label"></span>';
      row.querySelector(".label").textContent = item.name;

      const children = document.createElement("div");
      children.className = "node-children";

      row.addEventListener("click", async () => {
        const opening = !node.classList.contains("open");
        node.classList.toggle("open");
        if (opening && !children.dataset.loaded) {
          children.dataset.loaded = "1";
          const A = api();
          if (A) {
            try {
              const subs = await A.list_subfolder(item.path);
              if (subs && subs.length) subs.forEach((s) => children.appendChild(buildNode(s)));
              else children.innerHTML = '<div class="empty-hint" style="padding:8px;font-size:11.5px">（空）</div>';
            } catch (e) {}
          }
        }
      });
      node.appendChild(row);
      node.appendChild(children);
    } else {
      row.innerHTML =
        '<svg class="ico" viewBox="0 0 24 24"><path d="M6.5 3.5h7l4.5 4.5v12.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20.5V5a1.5 1.5 0 0 1 1.5-1.5z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M13 3.5V8h4.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>' +
        '<span class="label"></span>';
      row.querySelector(".label").textContent = item.name;
      row.title = item.path;
      row.addEventListener("click", () => openFile(item.path));
      node.appendChild(row);
    }
    return node;
  }

  function markActiveTree() {
    const path = state.doc && state.doc.path;
    document.querySelectorAll(".node-row").forEach((r) => {
      r.classList.toggle("active", !!path && r.dataset.path === path);
    });
  }

  /* ---------------- recent ---------------- */
  function renderRecent() {
    const list = $("recentList");
    const recent = (state.cfg.recent || []).filter(Boolean);
    if (!recent.length) {
      list.innerHTML = '<div class="empty-hint">暂无最近打开记录</div>';
      return;
    }
    list.innerHTML = "";
    recent.forEach((p) => {
      const parts = p.split(/[\\/]/);
      const name = parts.pop();
      const dir = parts.join("\\");
      const el = document.createElement("div");
      el.className = "recent-item";
      const n = document.createElement("div"); n.className = "r-name"; n.textContent = name;
      const d = document.createElement("div"); d.className = "r-dir"; d.textContent = dir;
      el.appendChild(n); el.appendChild(d);
      el.title = p;
      el.addEventListener("click", () => openFile(p));
      list.appendChild(el);
    });
  }

  /* ---------------- actions ---------------- */
  async function openFile(path) {
    const A = api();
    if (!A) { toast("Python 后端未就绪"); return; }
    try {
      const res = path ? await A.open_path(path) : await A.pick_file();
      if (!res) return;
      if (res.kind === "folder") { renderFolder(res); return; }
      renderDoc({ path: res.path, name: res.name, dir: res.dir, content: res.content });
      markActiveTree();
      await loadConfig();
      renderRecent();
    } catch (e) {
      toast("打开失败：" + (e && e.message ? e.message : e));
    }
  }

  async function openFolder() {
    const A = api();
    if (!A) return;
    try {
      const res = await A.pick_folder();
      if (res) renderFolder(res);
    } catch (e) {
      toast("打开文件夹失败");
    }
  }

  async function reloadDoc() {
    const A = api();
    if (!A || !state.doc) return;
    if (state.trackSession) closeTrackSession(false); // 重载丢弃内存态，会话一并还原
    try {
      const res = await A.reload_doc(state.doc.path);
      if (res) {
        renderDoc({ path: res.path, name: res.name, dir: res.dir, content: res.content });
        toast("已重新加载");
      } else toast("文件不可用");
    } catch (e) { toast("重新加载失败"); }
  }

  /* ---------------- sidebar ---------------- */
  function toggleSidebar(force) {
    const layout = $("layout");
    const hidden = layout.classList.contains("sidebar-hidden");
    // force === true -> show, force === false -> hide, omitted -> toggle
    const show = typeof force === "boolean" ? force : hidden;
    layout.classList.toggle("sidebar-hidden", !show);
    saveConfig({ sidebar: show });
  }

  function switchTab(tab) {
    document.querySelectorAll(".stab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.dataset.panel === tab));
    if (tab === "recent") renderRecent();
  }

  /* ---------------- debug/test export ---------------- */
  window.__MDR__ = { renderDoc, openFile, state, boot, switchTab, openInTab, closeTab, activateTab, renderTabs, tearOffTab, pointOutsideTabbar, insertImageMain, appendImageToDoc, toggleLineNumbers, applyLineNumbers, decorateLineNumbers, stripLineNumbers, doPrint, renderPreviewNow, syncPreviewToCaret, syncEditorToPreview, toggleEditor, toggleTracking, openTrackSession, closeTrackSession, openShortcutDialog, closeShortcutDialog, COMMANDS, keyOf, comboOf, refreshShortcutHints, toggleRevising, acceptRevision, rejectRevision, acceptAllRevisions, rejectAllRevisions, addComment, addCommentReply, setCommentResolved, deleteComment, renderRevMargin, applyRevHosts, positionRevMargin, serializeDoc, normalizeDoc, buildMarkedSrc, performUndo, performTrackUndo, pushUndo, doFind, findStep, applyFmt, buildFmtBar, FMT_ACTIONS, buildDocxModel, rasterizeMermaidSvg, doExportDocx, jumpToLine, loadAllSegments, updateSegmentWindow, embedImages, extractImages, insertImageData, mediaHash, repairMissingImages, repairImagesManual, relImageRefs, rewriteImageRefs, segInfo: () => segState ? { segments: segState.idx.segments.length, loaded: segState.loaded.size, avgLine: Math.round(segState.avgLine * 10) / 10, heights: segState.heights.slice() } : null };

  /* ---------------- 应用内菜单栏控制器 ---------------- */
  // 菜单动作统一走 __mdr.menu(action)（与快捷键/原生菜单时代同一管线）。
  (function setupMenubar() {
    const bar = document.getElementById("menubar");
    if (!bar) return;
    const open = () => bar.querySelector(".menubar-menu.open");
    function closeAll() {
      bar.querySelectorAll(".menubar-menu.open").forEach((m) => m.classList.remove("open"));
    }
    bar.querySelectorAll(".menubar-top").forEach((top) => {
      const menu = top.parentElement;
      top.addEventListener("click", (e) => {
        e.stopPropagation();
        const wasOpen = menu.classList.contains("open");
        closeAll();
        if (!wasOpen) menu.classList.add("open");
      });
      top.addEventListener("mouseenter", () => {
        if (open() && open() !== menu) { closeAll(); menu.classList.add("open"); }
      });
    });
    bar.querySelectorAll(".menubar-entry").forEach((en) => {
      en.addEventListener("click", () => {
        closeAll();
        const action = en.getAttribute("data-action");
        if (action) window.__mdr.menu(action);
      });
    });
    document.addEventListener("click", (e) => {
      if (open() && !bar.contains(e.target)) closeAll();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && open()) closeAll();
    });
  })();

  /* ---------------- native menu dispatcher ---------------- */
  window.__mdr = window.__mdr || {};
  window.__mdr.menu = function (action) {
    switch (action) {
      case "file.open": openFile(); break;
      case "file.openFolder": openFolder(); break;
      case "file.new": newFile(); break;
      case "file.save": saveActive(); break;
      case "file.saveAs": saveActiveAs(); break;
      case "file.closeTab": if (state.activeTabId != null) closeTab(state.activeTabId); break;
      case "file.quit": confirmQuit(); break;
      case "edit.toggleEdit": toggleEditor(); break;
      case "edit.track": toggleTracking(); break;
      case "edit.revise": toggleRevising(); break;
      case "view.markup": toggleMarkup(); break;
      case "edit.find": openFind(state.find.replaceVisible); break;
      case "edit.replace": openReplace(); break;
      case "view.sidebar": toggleSidebar(); break;
      case "view.toc": toggleSidebar(true); switchTab("toc"); break;
      case "view.theme": toggleTheme(); break;
      case "view.zoomIn": setZoom(state.zoom + 0.1); break;
      case "view.zoomOut": setZoom(state.zoom - 0.1); break;
      case "view.zoomReset": setZoom(1); break;
      case "view.lineNumbers": toggleLineNumbers(); break;
      case "edit.insertImage": insertImageMain(); break;
      case "view.reload": reloadDoc(); break;
      case "file.print": doPrint(); break;
      case "file.exportDocx": doExportDocx(); break;
      case "help.shortcuts": openShortcutDialog(); break;
      case "help.about": api() && api().get_version && api().get_version().then((v) =>
        toast(v.name + " v" + v.version + " · 离线 Markdown 阅读器")).catch(() => {}); break;
    }
  };
  // merge: keep the menu dispatcher installed above
  Object.assign(window.__mdr, {
    onExternalOpen: async function (paths) {
      if (!paths || !paths.length) return;
      const A = api();
      if (!A) return;
      const opened = [];
      let folderRes = null;
      for (const p of paths) {
        try {
          const res = await A.open_path(p);
          if (res && res.kind === "doc") {
            openInTab({ path: res.path, name: res.name, dir: res.dir, content: res.content });
            opened.push(res.path);
          } else if (res && res.kind === "folder") {
            folderRes = res;
          }
        } catch (e) {}
      }
      if (folderRes) renderFolder(folderRes);
      if (opened.length) {
        const first = state.tabs.find((t) => t.doc && t.doc.path === opened[0]);
        if (first && state.activeTabId !== first.id) activateTab(first.id);
        markActiveTree();
        await loadConfig();
        renderRecent();
      } else if (!folderRes) {
        toast("无法打开该文件");
      }
    },
  });

  /* ---------------- drop zone ---------------- */
  function setupDropZone() {
    const overlay = $("dropOverlay");
    if (!overlay) return;
    let depth = 0;
    // 仅文件拖拽显示遮罩/接管放置；内部标签拖拽不算（否则拖标签经过正文区
    // 会弹出"拖放文件"遮罩，且 window drop 会吞掉释放事件）
    const isFileDrag = (e) => !!(e.dataTransfer && e.dataTransfer.types
      && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0);

    window.addEventListener("dragenter", (e) => { if (!isFileDrag(e)) return; depth++; overlay.classList.add("show"); });
    window.addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) overlay.classList.remove("show"); });
    window.addEventListener("dragover", (e) => { if (isFileDrag(e)) e.preventDefault(); });
    window.addEventListener("drop", async (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      depth = 0;
      overlay.classList.remove("show");
      const A = api();
      if (!A) return;
      try {
        const paths = await A.take_dropped();
        if (paths && paths.length) window.__mdr.onExternalOpen(paths);
      } catch (err) {}
    });

    setInterval(async () => {
      const A = api();
      if (!A) return;
      if (!startupConsumed) { try { await consumeStartupFile(); } catch (e) {} }
      try {
        const paths = await A.take_dropped();
        if (paths && paths.length) window.__mdr.onExternalOpen(paths);
      } catch (err) {}
    }, 800);
  }

  /* ---------------- keyboard ---------------- */
  // 键盘事件 → 规范组合键字符串（"Ctrl+Shift+E" / "F5"），纯修饰键返回 ""
  function comboOf(e) {
    const k = e.key;
    if (!k || k === "Control" || k === "Shift" || k === "Alt" || k === "Meta") return "";
    let key;
    if (/^[a-z0-9]$/i.test(k)) key = k.toUpperCase();
    else if (/^F\d{1,2}$/.test(k)) key = k.toUpperCase();
    else if (k === " ") key = "Space";
    else if (k === "Escape") key = "Esc";
    else if (k === "+") key = "="; // Ctrl+Shift+= 与 Ctrl+= 视为同一缩放命令
    else key = k;
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.shiftKey) parts.push("Shift");
    if (e.altKey) parts.push("Alt");
    parts.push(key);
    return parts.join("+");
  }
  function keyOf(id) {
    const cmd = COMMANDS.find((c) => c.id === id);
    const overrides = state.cfg.shortcuts || {};
    return (cmd && overrides[id]) || (cmd && cmd.def) || "";
  }
  function setupKeyboard() {
    window.addEventListener("keydown", (e) => {
      const combo = comboOf(e);
      if (combo) {
        // 文本框内无修饰键的按键不触发命令（允许单键绑定的同时不干扰输入）
        const t = e.target;
        const typing = t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT");
        if (!(typing && !e.ctrlKey && !e.metaKey && !e.altKey)) {
          const cmd = COMMANDS.find((c) => keyOf(c.id) === combo);
          if (cmd) { e.preventDefault(); cmd.run(); return; }
        }
      }
      if (e.key === "Escape") {
        if (state.trackSession) { closeTrackSession(true); return; } // Esc = 保存并关闭
        if (!$("shortcutModal").hidden) { closeShortcutDialog(); return; }
        if (state.find.visible) { closeFind(); return; }
        const lb = document.querySelector(".lightbox.show");
        if (lb) lb.classList.remove("show");
      }
    });
  }

  /* ---------------- shortcut settings dialog ---------------- */
  let scCaptureId = null;
  function bindShortcutDialog() {
    $("scClose").addEventListener("click", closeShortcutDialog);
    $("scResetAll").addEventListener("click", () => {
      state.cfg.shortcuts = {};
      saveConfig({ shortcuts: {} });
      renderShortcutRows();
      refreshShortcutHints();
      $("scHint").textContent = "已全部恢复默认";
    });
    // 点击遮罩空白处关闭
    $("shortcutModal").addEventListener("click", (e) => {
      if (e.target === $("shortcutModal")) closeShortcutDialog();
    });
  }
  function openShortcutDialog() {
    renderShortcutRows();
    $("scHint").textContent = "点击「修改」后按下新组合键；Esc 取消录入";
    $("shortcutModal").hidden = false;
  }
  function closeShortcutDialog() {
    scCaptureId = null;
    $("shortcutModal").hidden = true;
  }
  function renderShortcutRows() {
    const list = $("scList");
    list.innerHTML = "";
    const overrides = state.cfg.shortcuts || {};
    COMMANDS.forEach((cmd) => {
      const row = document.createElement("div");
      row.className = "sc-row";
      row.dataset.id = cmd.id;
      const label = document.createElement("span");
      label.className = "sc-label";
      label.textContent = cmd.label;
      const kbd = document.createElement("span");
      kbd.className = "sc-kbd";
      kbd.textContent = overrides[cmd.id] || cmd.def;
      const editBtn = document.createElement("button");
      editBtn.className = "sc-btn";
      editBtn.textContent = "修改";
      editBtn.addEventListener("click", () => startCapture(cmd.id));
      const resetBtn = document.createElement("button");
      resetBtn.className = "sc-btn";
      resetBtn.textContent = "恢复默认";
      resetBtn.addEventListener("click", () => setShortcut(cmd.id, null));
      row.appendChild(label);
      row.appendChild(kbd);
      row.appendChild(editBtn);
      row.appendChild(resetBtn);
      list.appendChild(row);
    });
  }
  function startCapture(id) {
    scCaptureId = id;
    $("scList").querySelectorAll(".sc-row").forEach((r) => {
      r.classList.toggle("capturing", r.dataset.id === id);
      if (r.dataset.id === id) r.querySelector(".sc-kbd").textContent = "按下新组合键…";
    });
    $("scHint").textContent = "按下新组合键（Esc 取消）；Backspace 恢复默认";
  }
  function setShortcut(id, combo) {
    if (!COMMANDS.some((c) => c.id === id)) return;
    if (!state.cfg.shortcuts) state.cfg.shortcuts = {};
    if (combo == null) delete state.cfg.shortcuts[id];
    else state.cfg.shortcuts[id] = combo;
    saveConfig({ shortcuts: state.cfg.shortcuts });
    scCaptureId = null;
    renderShortcutRows();
    refreshShortcutHints();
    $("scHint").textContent = "点击「修改」后按下新组合键；Esc 取消录入";
  }
  // 录入态按键拦截（capture 阶段，先于命令分发）
  function handleCaptureKeydown(e) {
    if (scCaptureId == null) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      scCaptureId = null;
      renderShortcutRows();
      $("scHint").textContent = "已取消录入";
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") { setShortcut(scCaptureId, null); return; }
    const combo = comboOf(e);
    if (!combo) return;
    const clash = COMMANDS.find((c) => c.id !== scCaptureId && keyOf(c.id) === combo);
    if (clash) {
      scCaptureId = null;
      renderShortcutRows();
      $("scHint").textContent = "与「" + clash.label + "」冲突，请换一个组合键";
      return;
    }
    setShortcut(scCaptureId, combo);
  }
  // 菜单栏 <kbd> 与工具栏按钮 title 按当前键位刷新
  function refreshShortcutHints() {
    document.querySelectorAll(".menubar-entry[data-action]").forEach((en) => {
      const combo = keyOf(en.getAttribute("data-action"));
      const kbd = en.querySelector("kbd");
      if (kbd) kbd.textContent = combo || "";
    });
    const titleMap = {
      btnOpen: "file.open", btnFolder: "file.openFolder", btnReload: "view.reload",
      btnEdit: "edit.toggleEdit", btnTrack: "edit.track", btnRev: "edit.revise", btnMarkup: "view.markup", btnInsertImage: "edit.insertImage", btnSidebar: "view.sidebar",
      btnToc: "view.toc", btnTheme: "view.theme", btnZoomOut: "view.zoomOut",
      btnZoomIn: "view.zoomIn", btnPrint: "file.print",
    };
    Object.keys(titleMap).forEach((btnId) => {
      const btn = $(btnId);
      if (!btn) return;
      if (!btn.dataset.baseTitle) btn.dataset.baseTitle = btn.title.replace(/\s*\(.+\)\s*$/, "");
      const combo = keyOf(titleMap[btnId]);
      btn.title = combo ? btn.dataset.baseTitle + " (" + combo + ")" : btn.dataset.baseTitle;
    });
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    // 嵌入图片解析：mdr-media://id → 当前文档内存映射的 data URL（解析期同步完成）
    if (window.MDRender && MDRender.setAssetResolver) {
      MDRender.setAssetResolver((src) => {
        if (typeof src !== "string" || !src.startsWith("mdr-media://")) return src;
        const id = src.slice("mdr-media://".length);
        const doc = state.doc;
        const m = doc && doc._media && doc._media[id];
        return m ? "data:" + m.mime + ";base64," + m.data : src;
      });
    }
    const cfg = await loadConfig();
    applyTheme(cfg.theme || "light");
    state.zoom = 1;
    applyZoom();
    if (cfg.sidebar === false) $("layout").classList.add("sidebar-hidden");
    $("btnMarkup").classList.toggle("active", cfg.showMarkup !== false);
    if (cfg.lineNumbers === true) $("content").classList.add("linenum");
    WELCOME_HTML = $("content").innerHTML;

    $("btnOpen").addEventListener("click", () => openFile());
    $("btnFolder").addEventListener("click", openFolder);
    $("btnReload").addEventListener("click", reloadDoc);
    $("btnSidebar").addEventListener("click", () => toggleSidebar());
    $("btnToc").addEventListener("click", () => { toggleSidebar(true); switchTab("toc"); });
    $("btnTheme").addEventListener("click", toggleTheme);
    $("btnZoomIn").addEventListener("click", () => setZoom(state.zoom + 0.1));
    $("btnZoomOut").addEventListener("click", () => setZoom(state.zoom - 0.1));
    $("zoomLabel").addEventListener("click", () => setZoom(1));
    $("btnPrint").addEventListener("click", doPrint);
    $("btnInsertImage").addEventListener("click", insertImageMain);
    $("btnNewTab").addEventListener("click", () => openFile());
    $("btnRefreshFolder").addEventListener("click", async () => {
      if (!state.folder || !api()) return;
      try { renderFolder(await api().list_folder(state.folder.folder)); } catch (e) {}
    });

    bindWelcome();

    document.querySelectorAll(".stab").forEach((b) => {
      b.addEventListener("click", () => switchTab(b.dataset.tab));
    });

    const reader = $("reader");
    let ticking = false;
    reader.addEventListener("scroll", () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        updateProgress();
        updateActiveToc();
        if (segState) scheduleSegmentWindow(); // 分段模式：停稳后加载/卸载段
        // 反向同步：用户浏览预览时编辑器跟随（光标同步引起的滚动已上锁跳过）
        if (Date.now() >= previewScrollLockUntil) syncEditorToPreview();
        ticking = false;
      });
    });
    // 窗口尺寸变化 → 批注栏左缘与卡片位置重算
    let marginTick = false;
    window.addEventListener("resize", () => {
      if (marginTick) return;
      marginTick = true;
      requestAnimationFrame(() => { positionRevMargin(); marginTick = false; });
    });

    setupKeyboard();
    window.addEventListener("keydown", handleCaptureKeydown, true); // 快捷键录入拦截（capture）
    setupDropZone();
    bindEditor();
    buildFmtBar($("fmtBar"), "editor");
    buildFmtBar($("trackFmtBar"), "trackText");
    bindTracking();
    bindPreviewPaste();
    bindTabDnD();
    bindShortcutDialog();
    bindQuitModal();
    bindFindBar();
    $("sidebarEdge").addEventListener("click", () => toggleSidebar());
    refreshShortcutHints();
    // Ctrl+滚轮 全局内容缩放
    window.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom(state.zoom + (e.deltaY < 0 ? 0.1 : -0.1));
    }, { passive: false });
    renderRecent();

    // Open a file passed on the command line ("Open with" / drag onto exe).
    await consumeStartupFile();
    // 恢复上次会话的标签页（仅路径仍存在的）；
    // --new-window 拖出实例跳过恢复：独立窗口只显示拖出的那一个标签。
    let newWindowMode = false;
    try {
      const A = api();
      newWindowMode = !!(A && A.is_new_window && await A.is_new_window());
    } catch (e) {}
    state.newWindowMode = newWindowMode; // 拖出窗口：不恢复也不保存会话（与主窗口共用配置）
    if (!newWindowMode) await restoreSession();
  }

  function bindWelcome() {
    $("ctaOpen").addEventListener("click", () => openFile());
    $("ctaFolder").addEventListener("click", openFolder);
  }

  let startupConsumed = false;
  async function consumeStartupFile() {
    if (startupConsumed) return;
    const A = api();
    if (!A || !A.take_startup_file) return;
    try {
      const st = await A.take_startup_file();
      if (!st) { startupConsumed = true; return; }
      startupConsumed = true;
      if (st.kind === "doc") {
        renderDoc({ path: st.path, name: st.name, dir: st.dir, content: st.content });
        markActiveTree();
        await loadConfig();
        renderRecent();
      } else if (st.kind === "folder") {
        renderFolder(st);
      }
    } catch (e) { /* retry later via the interval below */ }
  }

  /* ---------------- self test (dev only, #selftest=1) ---------------- */
  /* 两阶段：early(DOMContentLoaded，监听器未绑) 只测渲染；final(pywebviewready
     后 300ms) 跑完整 UI 流程。main.py 只接受 phase==="final" 的结果。 */
  // 等待当前文档里的 mermaid 块渲染完成（真 mermaid 为异步 ESM，mini 为同步）。
  async function waitMermaidBlocks() {
    const deadline = Date.now() + 8000;
    for (;;) {
      const blocks = [...$("content").querySelectorAll(".mermaid-block")];
      const pending = blocks.filter((b) => {
        if (b.querySelector(".mermaid-svg")) return false;
        const src = b.querySelector(".mermaid-src");
        return !(src && !src.hidden);
      });
      if (!pending.length || Date.now() > deadline) return;
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  async function runSelfTest(isFinal) {
    const results = { progress: isFinal ? "final-start" : "early-start" };
    try {
      const md = [
        "# Title", "", "**bold** *it* ~~del~~ ==mark== `code`", "",
        "- a", "  - nested", "", "| h | h2 |", "| - | - |", "| c | c2 |", "",
        "```python", "def f(): return 1", "```", "", "> quote", "",
        "ref[^1]", "", "[^1]: note", "",
        "<script>window.__XSS=1<\/script>",
        "<img src=x onerror=\"window.__XSS=2\">",
        "[bad](javascript:window.__XSS=3)",
        "![bad](javascript:window.__XSS=4)",
      ].join("\n");
      const html = MDRender.parse(md);
      const box = document.createElement("div");
      box.className = "markdown-body";
      box.innerHTML = html;
      document.body.appendChild(box);

      const q = (s) => box.querySelector(s);
      results.h1 = !!q("h1");
      results.bold = !!q("strong");
      results.del = !!q("del");
      results.mark = !!q("mark");
      results.table = !!q("table");
      results.nestedList = box.querySelectorAll("ul").length >= 2;
      results.codeKw = !!q(".tok-kw");
      results.blockquote = !!q("blockquote");
      results.footnote = !!q(".footnote-def");
      results.noScriptTag = box.querySelectorAll("script").length === 0;
      results.noOnerror = !box.querySelector("img[onerror]");
      results.noJsHref = !box.querySelector('a[href^="javascript:"]');
      results.xssDidNotRun = typeof window.__XSS === "undefined";
      box.remove();

      // regression: indented footnote definitions
      const ind = MDRender.parse("body text\n\n  [^2]: indented note");
      const box2 = document.createElement("div");
      box2.innerHTML = ind;
      results.indentedFootnote = !!box2.querySelector(".footnote-def");
      results.footnoteNotParagraph = !box2.querySelector("p .fn-ref") || !!box2.querySelector(".footnote-defs");

      // regression: task list renders a checkbox
      const tl = MDRender.parse("- [x] done\n- [ ] todo");
      const box3 = document.createElement("div");
      box3.innerHTML = tl;
      results.taskCheckbox = box3.querySelectorAll("input[type=checkbox]").length === 2;

      // robustness: CRLF input and empty input must not throw
      MDRender.parse("a\r\nb\r");
      MDRender.parse("");
      results.robustInput = true;

      // KaTeX: vendored library loaded and used for math (mathsf/tag support)
      results.katexLoaded = typeof katex !== "undefined" && typeof katex.renderToString === "function";
      try {
        const kh = katex.renderToString("\\mathsf{G}=(\\omega_c-\\omega_a)\\tag{Eq. 3}", { displayMode: true, throwOnError: true, output: "html" });
        results.katexRender = kh.indexOf("katex") !== -1 && kh.indexOf("\\mathsf") === -1;
      } catch (e) {
        results.katexRender = false;
      }
      results.katexUsed = MDRender.parse("$$\n\\mathsf{G}=1\n$$").indexOf("katex") !== -1;
      // 重复 \tag（PDF/Word 转换产物）必须清洗后正常渲染，不得出现红色错误文本
      const dedupHtml = MDRender.parse("$$\n\\gamma=\\rho g\\tag{15}\\tag{15}\n$$");
      results.katexDedupTag = dedupHtml.indexOf("katex-error") === -1 && dedupHtml.indexOf("katex") !== -1;
      // 原始 HTML 块（转换产物的 HTML 表格/div）内的行内公式也要渲染
      const htmlMath = MDRender.parse('<table><tr><td>$g_{n}$</td><td>$m \\cdot s^{-1}$</td></tr></table>');
      results.katexHtmlBlock = htmlMath.indexOf("katex") !== -1 && htmlMath.indexOf("$g_{n}$") === -1;
      // 大文档懒渲染：lazyMath 输出占位（data-tex），renderMathInner 可补渲染
      const lazyHtml = MDRender.parse("$$\n\\omega_c=1\n$$", { lazyMath: true });
      results.katexLazy = lazyHtml.indexOf("math-pending") !== -1 && lazyHtml.indexOf("data-tex") !== -1
        && MDRender.renderMathInner("\\omega_c=1", true).indexOf("katex") !== -1;

      // 分段索引：围栏内空行不切段、段行号连续覆盖全文、标题/引用定义收集
      const segLines = ["para", "", "```", "code", "", "code", "```", ""];
      for (let i = 0; i < 30000; i++) segLines.push("x" + i, "");
      segLines.push("# H", "");
      const segIdx = MDRender.buildSegments(segLines.join("\n"));
      results.segIndex = segIdx.segments.length > 1
        && segIdx.segments.every((s, i) => i === 0 || s.startLine === segIdx.segments[i - 1].endLine + 1)
        && segIdx.segments[0].endLine > 7
        && segIdx.headings.length === 1 && segIdx.headings[0].text === "H";
      // 段解析：全局 refs 生效 + data-src-line 带全文行号偏移
      const segHtml = MDRender.parse("see [x][r]\n", { refs: { r: { href: "http://a", title: "" } }, lineOffset: 100 });
      results.segParse = segHtml.indexOf('href="http://a"') !== -1 && segHtml.indexOf('data-src-line="100"') !== -1;


      // perf smoke: 200KB doc renders in < 2s
      const big = Array.from({ length: 2000 }, (_, i) => `## 节 ${i}\n\n段落${i} **粗** *斜* \`code\`\n`).join("\n");
      const t0 = performance.now();
      MDRender.parse(big);
      results.bigDocMs = Math.round(performance.now() - t0);
      results.bigDocFast = results.bigDocMs < 2000;

      // ---- UI flow tests (drive real DOM through __MDR__ hooks) ----
      // 仅在 final 阶段执行（此时 boot() 已绑定全部监听器）
      if (isFinal) {
      const M = window.__MDR__;
      results.uiHooksPresent = !!(M && M.renderDoc && M.boot && M.switchTab && M.state);

      // renderDoc: title, meta, TOC, copy button, link/img binding
      M.renderDoc({ path: "C:\\test\\sample.md", name: "sample.md", dir: "C:\\test", content: "# 大标题\n\n## 小节A\n\n正文 **b**\n\n```py\nx=1\n```\n\n[链](https://a.com) ![图](p.png)\n" });
      results.uiDocTitle = $("docTitle").textContent === "sample.md";
      results.uiTocBuilt = $("tocList").querySelectorAll(".toc-item").length >= 2;
      results.uiMetaSet = $("docMeta").textContent.includes("字符");
      results.uiCopyBtn = !!$("content").querySelector(".code-copy");
      results.uiImgDataSrc = !!$("content").querySelector("img[data-src]");
      results.uiLinkBound = !!$("content").querySelector("a[data-mdlink]");

      // theme toggle both ways
      const before = document.documentElement.getAttribute("data-theme");
      toggleTheme();
      const mid = document.documentElement.getAttribute("data-theme");
      toggleTheme();
      const after = document.documentElement.getAttribute("data-theme");
      results.uiThemeToggle = before !== mid && before === after;

      // zoom clamps and applies CSS var
      setZoom(3);
      results.uiZoomClampHigh = state.zoom <= 2.5;
      setZoom(0.1);
      results.uiZoomClampLow = state.zoom >= 0.6;
      setZoom(1);
      results.uiZoomLabel = $("zoomLabel").textContent === "100%";

      // tabs switch panels
      switchTab("toc");
      results.uiTabToc = document.querySelector('.panel[data-panel="toc"]').classList.contains("active");
      switchTab("files");
      results.uiTabFiles = document.querySelector('.panel[data-panel="files"]').classList.contains("active");

      // file tree renders dirs first and marks active doc
      renderFolder({ folder: "C:\\test", name: "test", items: [
        { type: "dir", name: "sub", path: "C:\\test\\sub" },
        { type: "file", name: "sample.md", path: "C:\\test\\sample.md" },
        { type: "file", name: "other.md", path: "C:\\test\\other.md" },
      ] });
      results.uiTreeRows = $("fileTree").querySelectorAll(".node-row").length === 3;
      results.uiTreeActive = Array.from($("fileTree").querySelectorAll(".node-row"))
        .some((r) => r.classList.contains("active") && r.dataset.path === "C:\\test\\sample.md");
      results.uiFolderHead = $("folderHead").hidden === false && $("folderName").textContent === "test";

      // recent list
      state.cfg.recent = ["C:\\x\\甲.md", "C:\\y\\乙.md"];
      renderRecent();
      results.uiRecent = $("recentList").querySelectorAll(".recent-item").length === 2;

      // keyboard: Ctrl+D toggles theme, Escape closes lightbox
      state.cfg.shortcuts = {}; // 清空持久化的覆盖键位，保证断言确定性
      const kTheme0 = document.documentElement.getAttribute("data-theme");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true }));
      const kTheme1 = document.documentElement.getAttribute("data-theme");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiKeyTheme = kTheme0 !== kTheme1;

      // image lightbox opens on click and closes on Escape
      const img = $("content").querySelector("img");
      let lbOk = false;
      if (img) {
        img.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        const lb = document.querySelector(".lightbox.show");
        lbOk = !!lb;
        if (lb) {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
          lbOk = lbOk && !document.querySelector(".lightbox.show");
        }
      }
      results.uiLightbox = lbOk;

      // progress bar reflects scroll state (0 at top)
      results.uiProgressAtTop = parseFloat($("readProgress").style.width) === 0;

      // sidebar toggle force-show semantics (regression)
      $("layout").classList.add("sidebar-hidden");
      toggleSidebar(true);
      results.uiSidebarForceShow = !$("layout").classList.contains("sidebar-hidden");
      toggleSidebar(false);
      results.uiSidebarForceHide = $("layout").classList.contains("sidebar-hidden");
      $("layout").classList.remove("sidebar-hidden");

      // ---- tab flow tests ----
      while (state.tabs.length) closeTab(state.tabs[0].id);
      M.renderDoc({ path: "C:\\t\\a.md", name: "a.md", dir: "C:\\t", content: "# A\n\n内容A" });
      M.renderDoc({ path: "C:\\t\\b.md", name: "b.md", dir: "C:\\t", content: "# B\n\n内容B" });
      results.uiTabsOpen = $("tabs").querySelectorAll(".tab").length === 2;
      results.uiTabActiveB = $("tabs").querySelector(".tab.active .tab-label").textContent === "b.md";
      results.uiTabbarVisible = $("tabbar").hidden === false;
      $("tabs").querySelector(".tab").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTabSwitch = $("docTitle").textContent === "a.md" && $("content").textContent.includes("内容A");
      closeTab(state.activeTabId);
      results.uiTabClose = $("tabs").querySelectorAll(".tab").length === 1 && $("docTitle").textContent === "b.md";
      // 关闭按钮回归：pointerdown 落在 X 上（指针捕获兜底不得劫持 click）→ click 仍能关闭
      const xBtn = $("tabs").querySelector(".tab .tab-close");
      xBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 }));
      xBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTabCloseAfterPointer = $("tabs").querySelectorAll(".tab").length === 0
        && $("content").innerHTML.includes("打开 Markdown 文件");
      results.uiTabWelcome = $("tabs").querySelectorAll(".tab").length === 0
        && $("tabbar").hidden === true
        && $("content").innerHTML.includes("打开 Markdown 文件");

      // ---- 标签页拖拽排序（合成 DnD 事件） ----
      M.renderDoc({ path: "C:\\t\\d1.md", name: "d1.md", dir: "C:\\t", content: "# D1" });
      M.renderDoc({ path: "C:\\t\\d2.md", name: "d2.md", dir: "C:\\t", content: "# D2" });
      M.renderDoc({ path: "C:\\t\\d3.md", name: "d3.md", dir: "C:\\t", content: "# D3" });
      const tabNames = () => Array.from($("tabs").querySelectorAll(".tab")).map((el) => el.querySelector(".tab-label").textContent).join(",");
      const byName = (nm) => Array.from($("tabs").querySelectorAll(".tab")).find((el) => el.querySelector(".tab-label").textContent === nm);
      // 拖 d3 到 d1 前半 → 插入其前；激活态不随拖拽变化
      const d3el = byName("d3.md");
      d3el.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true }));
      const d1el = byName("d1.md");
      let rr = d1el.getBoundingClientRect();
      d1el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: rr.left + 2, clientY: rr.top }));
      results.uiTabDragIndicator = d1el.classList.contains("drag-ind-before");
      d1el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: rr.left + 2, clientY: rr.top }));
      d3el.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true }));
      results.uiTabDragReorder = tabNames() === "d3.md,d1.md,d2.md" && state.activeTabId === state.tabs[0].id;
      // 拖 d1 到 d2 后半 → 插入其后
      const d1el2 = byName("d1.md");
      d1el2.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true }));
      const d2el = byName("d2.md");
      rr = d2el.getBoundingClientRect();
      d2el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: rr.right - 2, clientY: rr.top }));
      d2el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: rr.right - 2, clientY: rr.top }));
      d1el2.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true }));
      results.uiTabDragAfter = tabNames() === "d3.md,d2.md,d1.md";

      // ---- 拖拽光标：内部拖拽期间文档级 dragover 必须 preventDefault（否则"禁止"光标） ----
      const curTabEl = $("tabs").querySelector(".tab");
      curTabEl.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true }));
      const ovEv = new DragEvent("dragover", { bubbles: true, cancelable: true, clientX: 600, clientY: 600 });
      $("content").dispatchEvent(ovEv);
      results.uiDragCursorAllowed = ovEv.defaultPrevented === true;
      // drop 在标签栏容器上（未命中具体标签）→ dropReceived 置位，dragend 不触发拖出
      $("tabs").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: 600, clientY: 600 }));
      curTabEl.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true, clientX: 600, clientY: 600 }));
      results.uiDragCursorNoTear = $("tabs").querySelectorAll(".tab").length === 3;

      // ---- 拖出几何判定：标签栏内不拖出，栏外（正文区/工具栏方向/窗口外）拖出 ----
      const barR = $("tabbar").getBoundingClientRect();
      results.uiTearOffBarGeom = M.pointOutsideTabbar(barR.left + 20, barR.top + (barR.height / 2), 10) === false
        && M.pointOutsideTabbar(barR.left + 20, barR.bottom + 40, 10) === true
        && M.pointOutsideTabbar(barR.left + 20, barR.top - 40, 10) === true
        && M.pointOutsideTabbar(-50, -50, 10) === true;

      // ---- 主界面行号（视图 → 显示行号）----
      M.toggleLineNumbers(); // 开
      const firstAnchor = $("content").querySelector("[data-src-line]");
      const firstLn = firstAnchor ? firstAnchor.querySelector(":scope > .mdr-ln") : null;
      results.uiLineNumOn = $("content").classList.contains("linenum")
        && $("content").querySelectorAll(".mdr-ln").length > 0
        && !!firstLn
        && parseInt(firstLn.textContent, 10) === parseInt(firstAnchor.getAttribute("data-src-line"), 10) + 1;
      M.toggleLineNumbers(); // 关
      results.uiLineNumOff = !$("content").classList.contains("linenum")
        && $("content").querySelectorAll(".mdr-ln").length === 0
        && $("content").querySelectorAll(".mdr-ln-host").length === 0;

      // ---- 主工具栏「插入图片」（mock 对话框 → 嵌入并追加文末）----
      const picPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const lenBefore = (state.doc && state.doc.content || "").length;
      const mediaBefore = Object.keys((state.doc && state.doc._media) || {}).length;
      const origPick = window.pywebview.api.pick_image;
      const origReadAbs = window.pywebview.api.read_image_abs;
      window.pywebview.api.pick_image = async () => "C:\\t\\pic.png";
      window.pywebview.api.read_image_abs = async () => picPng;
      try {
        await M.insertImageMain();
      } finally {
        window.pywebview.api.pick_image = origPick;
        window.pywebview.api.read_image_abs = origReadAbs;
      }
      results.uiInsertImageMain = (state.doc.content.length > lenBefore)
        && state.doc.content.includes("mdr-media://")
        && Object.keys(state.doc._media || {}).length === mediaBefore + 1;

      // ---- 侧栏页签：目录 / 文件 / 最近 顺序，默认显示目录 ----
      const stabNames = () => Array.from(document.querySelectorAll(".stab")).map((b) => b.textContent.trim());
      results.uiSidebarTabOrder = stabNames().join(",") === "目录,文件,最近";
      switchTab("toc");
      results.uiSidebarDefaultToc = document.querySelector(".stab.active").dataset.tab === "toc"
        && document.querySelector(".panel.active").dataset.panel === "toc";

      // ---- 标签拖出（tear-off）拒绝路径：不触发进程拉起 ----
      M.renderDoc({ path: "", name: "新建.md", dir: "", content: "# 新建\n" });
      const noPathTab = state.tabs.find((t) => t.doc && !t.doc.path);
      if (noPathTab) {
        await M.tearOffTab(noPathTab.id);
        results.uiTearOffRefuseNoPath = state.tabs.includes(noPathTab); // 拒绝后标签仍在
        closeTab(noPathTab.id);
      } else results.uiTearOffRefuseNoPath = false;
      const dirtyTab = state.tabs.find((t) => t.doc && t.doc.path);
      if (dirtyTab) {
        const saved = dirtyTab.doc.content;
        dirtyTab.doc.content = saved + "\n临时改动";
        await M.tearOffTab(dirtyTab.id);
        results.uiTearOffRefuseDirty = state.tabs.includes(dirtyTab); // 脏标签拒绝拖出
        dirtyTab.doc.content = saved;
      } else results.uiTearOffRefuseDirty = false;

      while (state.tabs.length) closeTab(state.tabs[0].id);

      // ---- editor / save flow ----
      newFile();
      results.uiEditorOpens = state.editMode === true && $("editorWrap").hidden === false;
      $("editor").value = "# 新文件\n\nHello 编辑器";
      $("editor").dispatchEvent(new Event("input", { bubbles: true }));
      results.uiDirtyDot = $("tabs").querySelector(".tab.active .tab-label").textContent.startsWith("● ");
      results.uiEditorContentSync = currentTab().doc.content === "# 新文件\n\nHello 编辑器";
      exitEditMode();
      results.uiEditorExits = state.editMode === false && $("editorWrap").hidden === true;
      results.uiPreviewRerenders = $("content").textContent.includes("Hello 编辑器");
      results.uiDirtyPersist = $("tabs").querySelector(".tab.active .tab-label").textContent.startsWith("● ");
      // Ctrl+E 再进编辑模式
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiCtrlE = state.editMode === true;
      // 未保存关闭需二次确认
      const dirtyId = state.activeTabId;
      closeTab(dirtyId);
      results.uiDirtyGuard = state.tabs.some((t) => t.id === dirtyId);
      closeTab(dirtyId);
      results.uiDirtySecondClose = !state.tabs.some((t) => t.id === dirtyId) && state.tabs.length === 0;
      state.editMode = false;
      if (editorWrap()) editorWrap().hidden = true;

      // ---- quit confirm flow ----
      // 无脏标签：直接退出 —— 自检里不能真退，跳过；仅测脏标签确认弹窗。
      M.renderDoc({ path: "C:\\t\\q.md", name: "q.md", dir: "C:\\t", content: "# Q" });
      const qTab = currentTab();
      qTab.doc.content = "# Q 改过的内容";
      window.__mdr.menu("file.quit");
      results.uiQuitModalShows = $("quitModal").hidden === false
        && $("quitModalMsg").textContent.includes("1 个标签页未保存");
      $("quitCancel").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiQuitCancelAlive = $("quitModal").hidden === true && state.tabs.length === 1;
      // 清理：关闭脏标签（二次确认）避免影响后续
      closeTab(qTab.id);
      closeTab(qTab.id);

      // ---- mermaid flow ----
      M.renderDoc({ path: "C:\\t\\m.md", name: "m.md", dir: "C:\\t", content: "```mermaid\nflowchart LR\nA[开始] --> B[结束]\n```\n\n```py\nx=1\n```" });
      await waitMermaidBlocks();
      results.uiMermaidSvg = !!$("content").querySelector(".mermaid-svg svg");
      results.uiMermaidNodes = $("content").querySelectorAll(".mermaid-svg svg g.node").length === 2;
      results.uiMermaidEdges = $("content").querySelectorAll(".mermaid-svg svg path.flowchart-link").length === 1;
      results.uiMermaidCodeOk = !!$("content").querySelector(".code-block pre code");
      closeTab(state.activeTabId);

      // ---- mermaid stateDiagram-v2（v1.13.1：状态图不再回落纯代码）----
      M.renderDoc({ path: "C:\\t\\ms.md", name: "ms.md", dir: "C:\\t", content: "```mermaid\nstateDiagram-v2\n    [*] --> 地面断电\n    地面断电 --> 上电自检 : 上电\n    state 温度控制运行 {\n        [*] --> 制冷运行\n        制冷运行 --> 制热运行 : 低于下限\n        制热运行 --> 制冷运行 : 高于上限\n    }\n    上电自检 --> 温度控制运行 : 进入\n    温度控制运行 --> [*] : 结束\n```" });
      await waitMermaidBlocks();
      const msBlock = $("content").querySelector(".mermaid-block");
      const msSvg = msBlock && msBlock.querySelector(".mermaid-svg svg");
      results.uiMermaidState = !!msSvg && msSvg.querySelectorAll("g.node").length >= 4
        && msSvg.querySelectorAll("path.transition").length >= 6
        && msBlock.querySelector(".mermaid-src").hidden;
      results.uiMermaidStateNodes = !!msSvg && msSvg.querySelectorAll("g.node").length >= 4
        && msSvg.querySelectorAll("path.transition").length >= 6;
      results.uiMermaidCurves = !!msSvg && [...msSvg.querySelectorAll("path.transition")].every((p) => (p.getAttribute("d") || "").length > 4)
        && msSvg.querySelectorAll(".edgeLabel").length >= 5;
      closeTab(state.activeTabId);

      // ---- mermaid zoom controls ----
      M.renderDoc({ path: "C:\\t\\mz.md", name: "mz.md", dir: "C:\\t", content: "```mermaid\nflowchart LR\nA --> B --> C\n```" });
      await waitMermaidBlocks();
      const mzBlock = $("content").querySelector(".mermaid-block");
      results.uiMzControls = !!mzBlock && !!mzBlock.querySelector(".mermaid-zoomctrl");
      const mzIn = mzBlock.querySelector('[data-act="in"]');
      mzIn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const mzSvg = mzBlock.querySelector(".mermaid-svg svg");
      results.uiMzZoomIn = mzBlock.dataset.zoom === "1.25"
        && mzSvg.style.maxWidth === "none" && /px$/.test(mzSvg.style.width) && mzSvg.style.zoom === ""
        && mzBlock.querySelector(".mz-pct").value === "125%";
      mzBlock.querySelector('[data-act="reset"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiMzReset = mzBlock.dataset.zoom === "1" && mzBlock.querySelector(".mz-pct").value === "100%"
        && mzSvg.style.width === "" && mzSvg.style.maxWidth === "";
      // 手动输入百分比
      const pctInput = mzBlock.querySelector(".mz-pct");
      pctInput.value = "180%";
      pctInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      results.uiMzPctInput = mzBlock.dataset.zoom === "1.8" && pctInput.value === "180%"
        && parseFloat(mzSvg.style.width) > 0 && mzSvg.style.maxWidth === "none";
      pctInput.value = "abc";
      pctInput.dispatchEvent(new Event("blur"));
      results.uiMzPctInvalid = pctInput.value === "180%" && mzBlock.dataset.zoom === "1.8";
      pctInput.value = "9999%";
      pctInput.dispatchEvent(new Event("blur"));
      results.uiMzPctClamp = mzBlock.dataset.zoom === "4" && pctInput.value === "400%";
      mzBlock.querySelector('[data-act="reset"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      closeTab(state.activeTabId);

      // ---- 超宽 mermaid 图（固有宽 > 栏宽，max-width 钳制场景）----
      const wideSrc = "```mermaid\nflowchart TB\n"
        + Array.from({ length: 12 }, (_, i) => 'N' + i + '["可靠性指标定义节点' + i + '"]').join("\n") + "\n```";
      M.renderDoc({ path: "C:\\t\\mzw.md", name: "mzw.md", dir: "C:\\t", content: wideSrc });
      await waitMermaidBlocks();
      const zwBlock = $("content").querySelector(".mermaid-block");
      const zwSvg = zwBlock.querySelector(".mermaid-svg svg");
      const zwVp = zwBlock.querySelector(".mermaid-svg");
      results.uiMzWideFit = zwSvg.getBoundingClientRect().width <= zwVp.clientWidth + 1; // 100% 收缩适配
      zwBlock.querySelector('[data-act="in"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiMzWideOverflow = parseFloat(zwSvg.style.width) > zwVp.clientWidth
        && zwSvg.getBoundingClientRect().width > zwVp.clientWidth + 1
        && zwVp.scrollWidth > zwVp.clientWidth; // 放大后真正溢出，可滚动/平移
      closeTab(state.activeTabId);

      // ---- 编辑器行号栏 ----
      const gutterSrc = Array.from({ length: 120 }, (_, i) => "line " + (i + 1)).join("\n");
      M.renderDoc({ path: "C:\\t\\g.md", name: "g.md", dir: "C:\\t", content: gutterSrc });
      enterEditMode();
      // 方案 B：预览侧必须预留等宽空间（margin-left 随分栏宽度生效）
      results.uiSplitReserve = parseFloat(getComputedStyle($("reader")).marginLeft) >= 300;
      const gut = $("editorGutter"), ged = $("editor");
      results.uiGutterInit = gut.querySelectorAll(".gline").length === 120;
      ged.value = ged.value + "\nextra1\nextra2";
      ged.dispatchEvent(new Event("input", { bubbles: true }));
      results.uiGutterGrow = gut.querySelectorAll(".gline").length === 122;
      ged.value = gutterSrc;
      ged.dispatchEvent(new Event("input", { bubbles: true }));
      results.uiGutterShrink = gut.querySelectorAll(".gline").length === 120;
      const gedCs = getComputedStyle(ged), gutCs = getComputedStyle(gut);
      results.uiGutterAlign = gutCs.lineHeight === gedCs.lineHeight
        && gutCs.paddingTop === gedCs.paddingTop
        && gutCs.fontFamily === gedCs.fontFamily
        && gutCs.fontSize === gedCs.fontSize;
      ged.scrollTop = 300;
      ged.dispatchEvent(new Event("scroll"));
      results.uiGutterScrollSync = ged.scrollTop === 300 && gut.scrollTop === 300;

      // ---- 编辑分栏：左右布局 + 拖拽 + 实时预览 ----
      // （置于软换行/跟随测试之前：分栏断言依赖干净的布局状态）
      const ew = $("editorWrap"), ep = $("editorPane"), sd = $("splitDivider");
      const ewCs = getComputedStyle(ew);
      results.uiSplitLayout = ew.hidden === false
        && ewCs.display === "flex" && ewCs.flexDirection === "row"
        && !!ep && !!sd
        && $("content").offsetParent !== null; // 右侧预览窗格可见
      // 拖拽前重置为已知宽度：splitWidth 会持久化，避免跨轮状态污染断言
      $("layout").style.setProperty("--split-w", "460px");
      const wBefore = ep.getBoundingClientRect().width;
      sd.dispatchEvent(new MouseEvent("mousedown", { button: 0, clientX: 600, bubbles: true, cancelable: true }));
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 680, bubbles: true }));
      window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      const wAfter = ep.getBoundingClientRect().width;
      const expectedW = Math.min($("editorWrap").clientWidth - 160, Math.max(300, wBefore + 80));
      results.uiSplitDrag = wAfter === expectedW && Math.round(state.splitWidth) === expectedW;
      // 方案 B：预览侧必须预留等宽空间（margin-left 随分栏宽度生效）
      results.uiSplitReserve = results.uiSplitReserve !== false; // 已在 enterEditMode 后断言
      // 方案 B 几何一致性：预览左缘必须贴住编辑窗格右缘（≤2px），
      // 防止 margin 基准错位（如侧栏宽被重复计入）再次产生分栏死空间
      const paneRight = $("editorPane").getBoundingClientRect().right;
      const readerLeft = $("reader").getBoundingClientRect().left;
      results.uiSplitGap = (readerLeft - paneRight) <= 2;
      // 预览内容列必须紧贴分隔线（≤45px = read-inner 左内边距 40px + 容差）
      results.uiSplitContentFlush = ($("content").getBoundingClientRect().left - paneRight) <= 45;
      ged.value = "# 实时预览标题";
      ged.dispatchEvent(new Event("input", { bubbles: true }));
      renderPreviewNow();
      results.uiSplitLivePreview = $("content").querySelector("h1")
        && $("content").querySelector("h1").textContent === "实时预览标题";
      exitEditMode();
      results.uiSplitExit = ew.hidden === true;
      closeTab(state.activeTabId);

      // ---- 编辑器软换行：长行不横向溢出，行号栏高度与内容对齐 ----
      const longLine = "长行溢出测试 " + "很长的中文内容不带换行符 ".repeat(40);
      const wrapSrc = "# 换行测试\n\n" + longLine + "\n\n第二段\n\n" + "短行\n".repeat(30) + "结尾行";
      M.renderDoc({ path: "C:\\t\\w.md", name: "w.md", dir: "C:\\t", content: wrapSrc });
      enterEditMode();
      updateEditorGutter();
      results.uiEditorSoftWrap = ged.scrollWidth <= ged.clientWidth + 2;
      const gedPad = parseFloat(gedCs.paddingTop) + parseFloat(gedCs.paddingBottom);
      const gutPad = parseFloat(gutCs.paddingTop) + parseFloat(gutCs.paddingBottom);
      results.uiGutterWrapAlign = Math.abs((gut.scrollHeight - gutPad) - (ged.scrollHeight - gedPad)) <= 8
        && gut.querySelectorAll(".gline").length === wrapSrc.split("\n").length;
      // 行号块顶部与 textarea 首行顶部对齐（换行后首块高度 = 单行高）
      const gFirst = gut.querySelector(".gline");
      results.uiGutterFirstLine = !!gFirst
        && Math.abs(gFirst.getBoundingClientRect().height - parseFloat(gedCs.lineHeight)) <= 2;
      exitEditMode();
      closeTab(state.activeTabId);

      // ---- 预览跟随编辑位置（正向）与预览滚动跟随（反向） ----
      try {
        // 填充段落数按视口高度自适应：最大化窗口下内容必须仍可滚动
        const fillerN = Math.max(12, Math.ceil($("reader").clientHeight / 36) + 6);
        const filler = Array.from({ length: fillerN }, (_, i) => "填充段落" + (i + 1) + "：用于把第四节推到首屏之外。").join("\n\n");
        const followSrc = "# 第一节\n\n内容甲\n\n## 第二节\n\n内容乙\n\n" + filler + "\n\n## 第四节\n\n内容丁";
        M.renderDoc({ path: "C:\\t\\f.md", name: "f.md", dir: "C:\\t", content: followSrc });
        enterEditMode();
        const fEd = $("editor");
        const fReader = $("reader");
        const marker = followSrc.indexOf("## 第四节");
        fEd.setSelectionRange(marker, marker);
        fEd.dispatchEvent(new Event("input", { bubbles: true }));
        renderPreviewNow();
        const h4 = Array.from($("content").querySelectorAll("h2")).find((h) => h.textContent === "第四节");
        const h4Top = h4.getBoundingClientRect().top - fReader.getBoundingClientRect().top + fReader.scrollTop;
        const fDest = Math.max(0, h4Top - fReader.clientHeight * 0.25);
        const fMax = fReader.scrollHeight - fReader.clientHeight;
        const fExpected = Math.min(fDest, fMax); // 末节目标可能超出可滚动范围，按钳制值断言
        results.uiPreviewFollow = fReader.scrollTop > 0
          && Math.abs(fReader.scrollTop - fExpected) <= 4
          && h4.getBoundingClientRect().top - fReader.getBoundingClientRect().top < fReader.clientHeight; // 目标块在视口内可见
        // 反向同步：滚动预览到末块 → 编辑器应跟到对应源行附近
        const lastBlock = Array.from($("content").querySelectorAll("[data-src-line]")).pop();
        const lastTop = lastBlock.getBoundingClientRect().top - fReader.getBoundingClientRect().top + fReader.scrollTop;
        fReader.scrollTop = Math.max(0, lastTop - fReader.clientHeight * 0.25);
        M.syncEditorToPreview();
        results.uiPreviewReverseSync = fEd.scrollTop > 0
          && fEd.scrollTop >= (fEd.scrollHeight - fEd.clientHeight) * 0.4; // 末块靠后，编辑器应滚到下半区
        exitEditMode();
        closeTab(state.activeTabId);
      } catch (e) {
        results.uiPreviewFollow = false;
        results.uiPreviewReverseSync = false;
      }

      // ---- 显示模式内容栏宽度 ----
            results.uiContentWide = parseFloat(getComputedStyle($("content")).maxWidth) >= 1280;

      // ---- 打印样式与导出桥接 ----
      // 解析样式表：@media print 必须隐藏标签栏等界面元素，@page 必须声明 A4
      let printHideTabbar = false, printHideFindbar = false, pageA4 = false;
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch (e) { continue; }
        for (const rule of rules) {
          if (rule.media && /print/.test(rule.media.mediaText)) {
            for (const r of rule.cssRules) {
              const sel = r.selectorText || "";
              if (sel.includes(".tabbar")) printHideTabbar = true;
              if (sel.includes(".findbar")) printHideFindbar = true;
              if (r.type === 6 && /A4/i.test(r.cssText)) pageA4 = true; // @page 在 media 内
            }
          }
          if (rule.type === 6 && /A4/i.test(rule.cssText)) pageA4 = true; // CSSPageRule
        }
      }
      results.uiPrintCss = printHideTabbar && printHideFindbar && pageA4;
      results.uiPrintBridge = typeof window.__MDR__.doPrint === "function";

      // ---- Ctrl+wheel zoom ----
      const zoomBefore = state.zoom;
      window.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -120, cancelable: true }));
      results.uiWheelZoomIn = state.zoom > zoomBefore;
      window.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: 120, cancelable: true }));
      window.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: 120, cancelable: true }));
      results.uiWheelZoomOut = state.zoom < zoomBefore;
      setZoom(1);

      // ---- find & replace ----
      M.renderDoc({ path: "C:\\t\\f.md", name: "f.md", dir: "C:\\t", content: "alpha beta alpha\ngamma alpha" });
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiFindOpens = findBarEl().hidden === false && document.activeElement === $("findInput");
      $("findInput").value = "alpha";
      doFind("alpha"); // 输入框有 200ms 防抖，自检直接调搜索引擎保证同步确定性
      results.uiFindHighlights = $("content").querySelectorAll("mark.find-hl").length === 3;
      results.uiFindCount = $("findCount").textContent === "1/3";
      $("findNext").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiFindNext = $("findCount").textContent === "2/3"
        && $("content").querySelectorAll("mark.find-hl-current").length === 1;
      $("findPrev").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("findPrev").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiFindWrap = $("findCount").textContent === "3/3";
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      results.uiFindEscCloses = findBarEl().hidden === true
        && $("content").querySelectorAll("mark.find-hl").length === 0;
      // replace flow (Ctrl+H)
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "h", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiReplaceOpens = findBarEl().hidden === false && $("replaceRow").hidden === false;
      $("findInput").value = "alpha";
      doFind("alpha");
      $("replaceInput").value = "BETA";
      $("replaceOne").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiReplaceOne = currentTab().doc.content === "BETA beta alpha\ngamma alpha"
        && $("findCount").textContent === "1/2";
      $("replaceAll").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiReplaceAll = currentTab().doc.content === "BETA beta BETA\ngamma BETA"
        && $("content").querySelectorAll("mark.find-hl").length === 0;
      results.uiReplaceDirty = isDirty(currentTab());
      closeFind();
      closeTab(state.activeTabId);
      closeTab(state.activeTabId);

      // ---- find 隐藏文本过滤 + 失联标记重建 + 撤消 ----
      results.progress = "find-undo";
      // mermaid 源码参与检索（用户要求）：正文 1 处 + 图表源码 1 处 → 2/2；
      // 步进到图内命中时自动展开源码，关闭查找后收回
      M.renderDoc({ path: "C:\\t\\fm.md", name: "fm.md", dir: "C:\\t", content: "alpha here\n\n```mermaid\nflowchart TD\n  A[alpha node] --> B[done]\n```\n" });
      await waitMermaidBlocks();
      $("findInput").value = "alpha";
      doFind("alpha");
      const fmSrc = $("content").querySelector(".mermaid-src");
      results.uiFindMermaidCount = $("findCount").textContent === "1/2" && fmSrc.hidden === true;
      $("findNext").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiFindMermaidReveal = $("findCount").textContent === "2/2" && fmSrc.hidden === false;
      closeFind();
      results.uiFindMermaidCollapse = fmSrc.hidden === true;
      closeTab(state.activeTabId);
      // 旧 mark 脱离文档（重渲染场景）→ findStep 自动重建后再跳
      M.renderDoc({ path: "C:\\t\\fs.md", name: "fs.md", dir: "C:\\t", content: "alpha beta alpha\ngamma alpha" });
      $("findInput").value = "alpha";
      doFind("alpha");
      state.find.matches.forEach((m) => { if (m.mark) m.mark.replaceWith(document.createTextNode(m.mark.textContent)); });
      $("findNext").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiFindStaleRefind = $("content").querySelectorAll("mark.find-hl").length === 3
        && $("findCount").textContent === "2/3";
      closeFind();
      closeTab(state.activeTabId);
      // 撤消：替换可撤消恢复原文；栈上限 10 步
      M.renderDoc({ path: "C:\\t\\u.md", name: "u.md", dir: "C:\\t", content: "one two\n" });
      state.undo.length = 0;
      $("findInput").value = "two";
      $("replaceInput").value = "TWO";
      $("replaceAll").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiUndoPrep = currentTab().doc.content === "one TWO\n" && state.undo.length === 1;
      M.performUndo();
      results.uiUndoRestore = currentTab().doc.content === "one two\n";
      const realNow = Date.now;
      let tick = 0;
      Date.now = () => (tick += 1000); // 拉开间隔绕过 800ms 合并窗口
      try { for (let i = 0; i < 12; i++) M.pushUndo(currentTab(), "步" + i); } finally { Date.now = realNow; }
      results.uiUndoCap = state.undo.length === 10;
      state.undo.length = 0;
      closeTab(state.activeTabId);

      // ---- 追踪编辑 ----
      results.progress = "tracking";
      state.cfg.trackLayerPct = 45; // 重置持久化的悬浮层占比，保证断言确定性
      M.renderDoc({ path: "C:\\t\\tr.md", name: "tr.md", dir: "C:\\t", content: "# 追踪标题\n\n第一段内容\n\n第二段内容\n\n```py\nx=1\n```\n" });
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackToggle = $("layout").classList.contains("tracking") && $("btnTrack").classList.contains("active");
      const trBlocks = () => Array.from($("content").querySelectorAll("[data-src-line]"));
      const trP = trBlocks().find((el) => el.textContent === "第一段内容");
      results.uiTrackAnchorFound = !!trP;
      trP.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackLayerOpens = $("trackLayer").hidden === false && $("trackMask").hidden === false
        && $("trackText").value === "第一段内容"
        && $("trackLabel").textContent === "编辑块 · L3–L3";
      // 悬浮层尺寸下限：宽高各 ≥ 窗口对应维度的 45%（默认占比）
      const tlRect = $("trackLayer").getBoundingClientRect();
      results.uiTrackLayerSize = tlRect.width >= window.innerWidth * 0.45 - 1
        && tlRect.height >= window.innerHeight * 0.45 - 1;
      // 头部 ± 调节：步进 5%，当前会话即时生效并持久化
      $("trackSizeUp").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackLayerSizeAdjust = $("trackSizeLabel").textContent === "50%"
        && state.cfg.trackLayerPct === 50
        && $("trackLayer").getBoundingClientRect().width >= window.innerWidth * 0.5 - 1;
      $("trackSizeDown").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackLayerSizeRestore = $("trackSizeLabel").textContent === "45%"
        && state.cfg.trackLayerPct === 45;
      // 块内文字大小调节（先重置持久化配置保证确定性）
      state.cfg.trackFontSize = null;
      $("trackFontUp").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackFontAdjust = $("trackFontLabel").textContent === "14px"
        && $("trackText").style.fontSize === "14px"
        && state.cfg.trackFontSize === 14;
      $("trackFontDown").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackFontRestore = $("trackFontLabel").textContent === "13px"
        && $("trackText").style.fontSize === "13px"
        && state.cfg.trackFontSize === 13;
      $("trackText").value = "第一段内容（已修改）";
      $("trackSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackSave = currentTab().doc.content.includes("第一段内容（已修改）")
        && $("content").textContent.includes("第一段内容（已修改）")
        && $("trackLayer").hidden === true
        && $("layout").classList.contains("tracking"); // 保存后模式保持开启
      results.uiTrackDirty = isDirty(currentTab());
      // Esc = 保存并关闭
      const trP2 = trBlocks().find((el) => el.textContent === "第二段内容");
      trP2.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackText").value = "第二段内容（Esc 提交）";
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      results.uiTrackEscCommit = currentTab().doc.content.includes("第二段内容（Esc 提交）")
        && $("trackLayer").hidden === true;
      // 取消还原
      const trP3 = trBlocks().find((el) => el.textContent === "第二段内容（Esc 提交）");
      trP3.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const beforeCancel = currentTab().doc.content;
      $("trackText").value = "这段不应被写入";
      $("trackCancel").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiTrackCancel = currentTab().doc.content === beforeCancel && $("trackLayer").hidden === true;
      // 单会话：开新会话自动提交旧会话
      trBlocks()[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackText").value = "# 追踪标题（会话A）";
      const trB = trBlocks().find((el) => el.textContent === "第一段内容（已修改）");
      M.openTrackSession(trB);
      results.uiTrackSingleSession = currentTab().doc.content.includes("会话A")
        && state.trackSession && state.trackSession.blockEl === trB;
      M.closeTrackSession(false);
      // 互斥：进编辑模式先提交会话并关闭追踪
      trBlocks()[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackText").value = "# 追踪标题（互斥提交）";
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiTrackMutex = state.editMode === true
        && !$("layout").classList.contains("tracking")
        && !$("btnTrack").classList.contains("active")
        && currentTab().doc.content.includes("互斥提交");
      exitEditMode();
      results.uiTrackOff = !$("layout").classList.contains("tracking");
      closeTab(state.activeTabId);

      // ---- 嵌套结构点击内层：解析到最外层真实锚点块（伪锚点回归防线） ----
      results.progress = "nested-track";
      M.renderDoc({ path: "C:\\t\\nest.md", name: "nest.md", dir: "C:\\t", content: "# 标题\n\n- 外层列表项：\n\n  > 1. 内层条目甲\n  > 2. 内层条目乙\n\n尾段。\n" });
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const nestInner = [...$("content").querySelectorAll("blockquote li, blockquote p, li blockquote")]
        .find((e) => e.textContent.includes("内层条目甲"));
      results.uiTrackNestedNoFakeAnchor = nestInner == null || nestInner.closest("[data-src-line]").getAttribute("data-src-line") === "2";
      if (nestInner) {
        nestInner.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        results.uiTrackNestedResolvesOuter = state.trackSession != null
          && state.trackSession.start === 2
          && state.trackSession.original.includes("外层列表项")
          && state.trackSession.original.includes("内层条目甲");
        $("trackCancel").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true })); // 关追踪
      closeTab(state.activeTabId);

      // ---- 修订/批注（v1.1.0） ----
      results.progress = "revision";
      state.cfg.trackLayerPct = 45;
      M.renderDoc({ path: "C:\\t\\rv.md", name: "rv.md", dir: "C:\\t", content: "# 计划\n\n第一段原始内容。\n\n第二段原始内容。\n\n第三段原始内容。\n" });
      $("btnRev").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiRevToggle = $("layout").classList.contains("revising") && $("layout").classList.contains("tracking");
      const rvTab = currentTab();
      const rvBlocks = () => [...$("content").querySelectorAll("[data-src-line]")];
      // 修订保存：正文不动、生成待审修订、浮层按钮变「保存修订」
      rvBlocks().find((e) => e.textContent === "第一段原始内容。").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiRevSaveLabel = $("trackSave").textContent === "保存修订" && $("trackComment").hidden === false;
      $("trackText").value = "第一段已被修订，新增一句。";
      $("trackSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiRevSaveCreatesRevision = rvTab.doc.content.includes("第一段原始内容。")
        && rvTab.rev.revisions.length === 1
        && rvTab.rev.revisions[0].oldSrc === "第一段原始内容。"
        && rvTab.rev.revisions[0].newSrc === "第一段已被修订，新增一句。";
      results.uiRevMarkedRender = !!$("content").querySelector("ins") && !!$("content").querySelector("del");
      // 同块再改：oldSrc 恒定、newSrc 更新（预填 newSrc 继续编辑）
      rvBlocks().find((e) => e.getAttribute("data-src-line") === "2").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiRevPrefill = $("trackText").value === "第一段已被修订，新增一句。";
      $("trackText").value = "第一段二次修订。";
      $("trackSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiRevUpdateSameBlock = rvTab.rev.revisions.length === 1
        && rvTab.rev.revisions[0].oldSrc === "第一段原始内容。"
        && rvTab.rev.revisions[0].newSrc === "第一段二次修订。";
      // 第二条修订（第三段，行 6）+ 批注（第二段，行 4）
      rvBlocks().find((e) => e.getAttribute("data-src-line") === "6").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackText").value = "第三段修订内容。";
      $("trackSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      rvBlocks().find((e) => e.getAttribute("data-src-line") === "4").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackComment").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiCmtAdd = rvTab.rev.comments.length === 1
        && rvTab.rev.comments[0].line === 4
        && rvTab.rev.comments[0].quote === "第二段原始内容。"
        && !!$("content").querySelector(".cmt-host");
      M.addCommentReply(rvTab, "c1", "请确认措辞");
      results.uiCmtReply = rvTab.rev.comments[0].replies.length === 1
        && rvTab.rev.comments[0].replies[0].text === "请确认措辞";
      M.setCommentResolved(rvTab, "c1", true);
      results.uiCmtResolve = rvTab.rev.comments[0].resolved === true && !$("content").querySelector(".cmt-host");
      // 接受行 2 修订（新源 3 行，delta +2）→ 行 6 修订平移到 8、批注平移到 6
      rvBlocks().find((e) => e.getAttribute("data-src-line") === "2").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackText").value = "第一段二次修订。\n\n新增的段落。";
      $("trackSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      M.acceptRevision(rvTab, rvTab.rev.revisions.find((r) => r.line === 2));
      results.uiRevAccept = rvTab.doc.content.includes("第一段二次修订。") && rvTab.doc.content.includes("新增的段落。")
        && rvTab.rev.revisions.length === 1 && rvTab.rev.revisions[0].line === 8
        && rvTab.rev.comments[0].line === 6;
      // 拒绝剩余修订：正文不变、记录清零
      const beforeReject = rvTab.doc.content;
      M.rejectRevision(rvTab, rvTab.rev.revisions[0]);
      results.uiRevReject = rvTab.doc.content === beforeReject && rvTab.rev.revisions.length === 0;
      // 侧边批注栏：统计与卡片（修订卡片含接受/拒绝按钮）
      M.renderDoc({ path: "C:\\t\\rv2.md", name: "rv2.md", dir: "C:\\t", content: "# 审阅\n\n目标段落。\n" });
      const rv2Tab = currentTab();
      rvBlocks().find((e) => e.getAttribute("data-src-line") === "2").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackText").value = "目标段落已修订。";
      $("trackSave").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      // 重开会话再添加批注（trackComment 依赖打开中的追踪会话）
      rvBlocks().find((e) => e.getAttribute("data-src-line") === "2").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      $("trackComment").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiMarginCards = $("revMargin").hidden === false
        && $("revMargin").querySelector(".rm-stats").textContent.includes("1 修订 · 1 批注")
        && $("revMargin").querySelectorAll(".rm-card.rm-rev").length === 1
        && $("revMargin").querySelectorAll(".rm-card.rm-cmt").length === 1
        && $("revMargin").querySelector(".rm-card.rm-rev").textContent.includes("接受")
        && $("revMargin").querySelector(".rm-card.rm-rev").textContent.includes("拒绝");
      // 嵌入回写：serializeDoc 含数据块；无数据不写块
      const ser = M.serializeDoc(rv2Tab);
      results.uiEmbedRoundtrip = ser.includes("```mdr-rev\n")
        && ser.includes("\"revisions\"") && ser.trimEnd().endsWith("```")
        && M.serializeDoc({ doc: { content: "# 纯净\n" }, rev: { revisions: [], comments: [] } }) === "# 纯净\n";
      // 嵌入加载：normalizeDoc 剥离块 → doc._rev → loadTabRev 装载
      const embDoc = M.normalizeDoc({ path: "C:\\t\\emb.md", name: "emb.md", dir: "C:\\t", content: "# 嵌入\n\n正文段落。\n\n```mdr-rev\n{\"version\":1,\"revisions\":[{\"id\":\"r1\",\"line\":2,\"oldSrc\":\"正文段落。\",\"newSrc\":\"已改。\",\"author\":\"a\",\"time\":\"t\",\"status\":\"pending\"}],\"comments\":[]}\n```\n" });
      results.uiEmbedStrip = embDoc.content === "# 嵌入\n\n正文段落。\n" && embDoc._rev != null && embDoc._rev.revisions.length === 1;
      M.deleteComment(rv2Tab, "c1");
      results.uiCmtDelete = rv2Tab.rev.comments.length === 0;
      M.rejectRevision(rv2Tab, rv2Tab.rev.revisions[0]);
      $("btnRev").dispatchEvent(new MouseEvent("click", { bubbles: true })); // 关修订模式
      results.uiRevOff = !$("layout").classList.contains("revising");
      closeTab(state.activeTabId);
      switchTab("files");

      // ---- 快捷键设置对话框 ----
      results.progress = "shortcuts";
      M.openShortcutDialog();
      results.uiScDialog = $("shortcutModal").hidden === false
        && $("scList").querySelectorAll(".sc-row").length === COMMANDS.length;
      const themeRow = $("scList").querySelector('.sc-row[data-id="view.theme"]');
      themeRow.querySelector(".sc-btn").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiScCapture = keyOf("view.theme") === "Ctrl+J"
        && (state.cfg.shortcuts || {})["view.theme"] === "Ctrl+J"; // 扁平 map：键 = 命令 id
      // 新键生效、旧键失效
      const kt0 = document.documentElement.getAttribute("data-theme");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiScNewKeyWorks = document.documentElement.getAttribute("data-theme") !== kt0;
      const kt1 = document.documentElement.getAttribute("data-theme");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiScOldKeyDead = document.documentElement.getAttribute("data-theme") === kt1; // 旧键不再切换
      // 冲突拒绝：zoomReset 改为 Ctrl+J（已被 theme 占用）
      const zrRow = $("scList").querySelector('.sc-row[data-id="view.zoomReset"]');
      zrRow.querySelector(".sc-btn").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", ctrlKey: true, bubbles: true, cancelable: true }));
      results.uiScConflict = keyOf("view.zoomReset") === "Ctrl+0"
        && $("scHint").textContent.includes("冲突");
      // 全部恢复默认 + 关闭
      $("scResetAll").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiScResetAll = keyOf("view.theme") === "Ctrl+D"
        && Object.keys(state.cfg.shortcuts || {}).length === 0;
      $("scClose").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiScClose = $("shortcutModal").hidden === true;

      // ---- 侧栏边缘收起箭头 ----
      results.progress = "sidebar-edge";
      results.uiSidebarEdge = !!$("sidebarEdge") && $("sidebarEdge").parentElement.id === "layout";
      $("sidebarEdge").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiSidebarEdgeHide = $("layout").classList.contains("sidebar-hidden");
      $("sidebarEdge").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiSidebarEdgeShow = !$("layout").classList.contains("sidebar-hidden");

      // ---- 格式化工具栏（v1.6.0） ----
      results.progress = "fmt-bar";
      results.uiFmtBarBuilt = $("fmtBar").querySelectorAll(".fmt-btn").length === FMT_ACTIONS.filter((a) => !a.sep).length
        && $("trackFmtBar").querySelectorAll(".fmt-btn").length === FMT_ACTIONS.filter((a) => !a.sep).length;
      M.renderDoc({ path: "C:\\t\\fmt.md", name: "fmt.md", dir: "C:\\t", content: "# 格式化\n\n普通段落文字。\n" });
      newFile(); // 直接进入编辑模式
      const ed = $("editor");
      ed.value = "# 格式化\n\n普通段落文字。\n";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      // 加粗：选中"普通段落文字"
      const boldStart = ed.value.indexOf("普通段落文字");
      ed.setSelectionRange(boldStart, boldStart + 6);
      M.applyFmt("editor", "bold");
      results.uiFmtBold = ed.value.includes("**普通段落文字**");
      // 再点一次 = 剥除（切换）
      ed.setSelectionRange(boldStart + 2, boldStart + 8);
      M.applyFmt("editor", "bold");
      results.uiFmtBoldToggle = ed.value.includes("普通段落文字。") && !ed.value.includes("**");
      // 标题前缀
      const hStart = ed.value.indexOf("普通段落文字");
      ed.setSelectionRange(hStart, hStart + 6);
      M.applyFmt("editor", "h2");
      results.uiFmtH2 = ed.value.includes("\n## 普通段落文字");
      // 有序列表多行编号
      ed.value = "甲行\n乙行\n丙行";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      ed.setSelectionRange(0, ed.value.length);
      M.applyFmt("editor", "ol");
      results.uiFmtOl = ed.value === "1. 甲行\n2. 乙行\n3. 丙行";
      M.applyFmt("editor", "ol"); // 再点剥除
      results.uiFmtOlToggle = ed.value === "甲行\n乙行\n丙行";
      // 居中容器：写入 → 渲染出 .md-center
      ed.value = "# 格式化\n\n:::center\n居中一行 **加粗**\n:::\n";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      M.renderPreviewNow();
      results.uiFmtCenterRender = !!$("content").querySelector(".md-center")
        && $("content").querySelector(".md-center").textContent.includes("居中一行");
      // 居中切换剥除
      const cStart = ed.value.indexOf(":::center");
      ed.setSelectionRange(cStart, ed.value.indexOf(":::", cStart + 3) + 3);
      M.applyFmt("editor", "center");
      results.uiFmtCenterToggle = !ed.value.includes(":::center") && ed.value.includes("居中一行");
      // 链接：选中文本 → [文本](https://)
      ed.value = "去这里看看";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      ed.setSelectionRange(0, 5);
      M.applyFmt("editor", "link");
      results.uiFmtLink = ed.value === "[去这里看看](https://)";
      // 表格模板插入
      ed.value = "";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      M.applyFmt("editor", "table");
      results.uiFmtTable = ed.value.startsWith("| 列一 | 列二 | 列三 |");
      // 工具栏按钮点击链路（模拟点击加粗按钮）
      ed.value = "点击加粗";
      ed.dispatchEvent(new Event("input", { bubbles: true }));
      const lastU = state.undo[state.undo.length - 1];
      if (lastU) lastU.at = Date.now() - 2000; // 拨老时间戳：强制下一步独立成栈
      ed.setSelectionRange(0, 4);
      $("fmtBar").querySelector('.fmt-btn[data-fmt="bold"]').dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiFmtBtnClick = ed.value === "**点击加粗**";
      // 撤消接入：工具栏编辑可 Ctrl+Z 回退
      M.performUndo();
      results.uiFmtUndo = ed.value === "点击加粗";
      // 追踪层工具栏作用于 trackText
      M.renderDoc({ path: "C:\\t\\trf.md", name: "trf.md", dir: "C:\\t", content: "# 追踪\n\n目标段落内容。\n" });
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      M.openTrackSession($("content").querySelector("[data-src-line]"));
      const tta = $("trackText");
      tta.setSelectionRange(0, tta.value.length);
      M.applyFmt("trackText", "bold");
      results.uiFmtTrack = tta.value.includes("**") && $("trackFmtBar").querySelectorAll(".fmt-btn").length > 0;
      // 追踪编辑：Ctrl+V 粘贴图片 → 嵌入媒体 + 短引用
      {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], "t.png", { type: "image/png" }));
        const pev = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(pev, "clipboardData", { value: dt });
        tta.dispatchEvent(pev);
        await new Promise((r) => setTimeout(r, 400));
        const ptab = currentTab();
        results.uiTrackPasteImage = tta.value.indexOf("mdr-media://") !== -1
          && !!ptab && !!ptab.doc._media && Object.keys(ptab.doc._media).length > 0;
      }
      M.closeTrackSession(false);
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true })); // 退出追踪模式
      exitEditMode();
      while (state.tabs.length) closeTab(state.tabs[0].id);

      // ---- 打印 CSS：菜单栏隐藏 + mermaid 打印适配（v1.6.0） ----
      results.progress = "print-css";
      const findPrintRule = (needle) => {
        for (const sheet of document.styleSheets) {
          let rules;
          try { rules = sheet.cssRules; } catch (e) { continue; }
          for (const r of rules) {
            if (r.media && Array.from(r.cssRules).some((c) => (c.selectorText || "").includes(needle))) return r;
          }
        }
        return null;
      };
      results.uiPrintMenubarCss = !!findPrintRule(".menubar");
      const printMermaid = findPrintRule(".mermaid-svg svg");
      results.uiPrintMermaidCss = !!printMermaid
        && Array.from(printMermaid.cssRules).some((c) => c.style && c.style.getPropertyValue("max-width") !== "");

      // ---- 追踪会话内撤消 + DOCX 导出模型（v1.7.0） ----
      results.progress = "track-undo-docx";
      M.renderDoc({ path: "C:\\t\\tu.md", name: "tu.md", dir: "C:\\t", content: "# 追踪撤消\n\n原始段落内容。\n" });
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      M.openTrackSession($("content").querySelector("[data-src-line]"));
      const tta2 = $("trackText");
      const tuOriginal = tta2.value;
      tta2.value = "改过的内容"; // 模拟键入（input 事件走会话撤消栈）
      tta2.dispatchEvent(new Event("input", { bubbles: true }));
      M.performTrackUndo();
      results.uiTrackUndo = tta2.value === tuOriginal;
      // 会话内撤消不动正文
      results.uiTrackUndoIsolated = currentTab().doc.content.includes("原始段落内容");
      // 工具栏改动同样可撤消
      tta2.setSelectionRange(0, tta2.value.length);
      M.applyFmt("trackText", "bold");
      results.uiTrackUndoPrep = tta2.value.startsWith("**");
      M.performTrackUndo();
      results.uiTrackUndoFmt = tta2.value === tuOriginal;
      M.closeTrackSession(false);
      $("btnTrack").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      // DOCX 模型：标题/加粗/链接/居中/列表/表格/代码
      M.renderDoc({ path: "C:\\t\\dx.md", name: "dx.md", dir: "C:\\t", content: "# 标题一\n\n正文 **加粗** *斜体* [链接](https://a.com)\n\n:::center\n居中段\n:::\n\n- 项目甲\n- 项目乙\n\n| 表头 | 列二 |\n| --- | --- |\n| 甲 | 乙 |\n\n```py\nx=1\n```\n" });
      const dmBlocks = M.buildDocxModel().blocks;
      results.uiDocxModel = dmBlocks[0].t === "h" && dmBlocks[0].level === 1
        && dmBlocks[1].t === "p" && dmBlocks[1].runs.some((r) => r.bold)
        && dmBlocks[1].runs.some((r) => r.href === "https://a.com")
        && dmBlocks[2].t === "p" && dmBlocks[2].align === "center"
        && dmBlocks.filter((b) => b.t === "li").length === 2
        && dmBlocks.some((b) => b.t === "table" && b.rows[0][0].header)
        && dmBlocks.some((b) => b.t === "code" && b.text.includes("x=1"));
      // 桥接方法已注册
      results.uiExportDocxBridge = typeof api().export_docx === "function";
      // 菜单点击链路：文件 → 导出 DOCX（桥接被调用且菜单关闭）
      const A0 = api();
      const origExport = A0.export_docx;
      let exportCalled = false;
      A0.export_docx = function () { exportCalled = true; return Promise.resolve({ ok: false, error: "canceled" }); };
      M.renderDoc({ path: "C:\\t\\menu.md", name: "menu.md", dir: "C:\\t", content: "# 菜单\n\n内容。\n" });
      const fileMenu = document.querySelector("#menubar .menubar-menu");
      fileMenu.querySelector(".menubar-top").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const docxEntry = fileMenu.querySelector('.menubar-entry[data-action="file.exportDocx"]');
      docxEntry.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      results.uiExportDocxMenu = exportCalled && !fileMenu.classList.contains("open");
      A0.export_docx = origExport;
      while (state.tabs.length) closeTab(state.tabs[0].id);
      // DOCX 导出修复回归：<center> 标题 / <h3 align> / mermaid SVG 捕获 / data URI 图片
      // （懒加载图片不阻塞导出的 decode 竞速修复，由实机 CDP 验证覆盖，见 INVENTORY。）
      M.renderDoc({ path: "C:\\t\\cx.md", name: "cx.md", dir: "C:\\t", content:
        "# 居中测试\n\n<center>表1 测试表标题</center>\n\n<h3 align=\"center\">图1 居中图题</h3>\n\n```mermaid\nflowchart LR\n    A --> B\n```\n\n![测试图](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==)\n" });
      // mermaid 渲染是异步的（真 mermaid 为 ESM 异步渲染），先等它完成；仍未出 SVG 时注入假 SVG 兜底
      await waitMermaidBlocks();
      const mb = $("content").querySelector(".mermaid-block");
      if (mb && !mb.querySelector(".mermaid-svg")) {
        const holder = document.createElement("div");
        holder.className = "mermaid-svg";
        holder.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="120" height="40"><rect x="1" y="1" width="118" height="38" fill="#fff"/><text x="10" y="25" font-size="12">A</text></svg>';
        mb.appendChild(holder);
      }
      const dm2 = M.buildDocxModel().blocks;
      // pngMap 路径：canvas 预栅格化的 PNG 进模型 img 字段
      const mmdSvgEl = $("content").querySelector(".mermaid-block .mermaid-svg svg");
      const dm2map = mmdSvgEl ? new Map([[mmdSvgEl, { png: "data:image/png;base64,iVBORw0KGgo=", w: 12, h: 5 }]]) : new Map();
      const dm2png = M.buildDocxModel(dm2map).blocks;
      results.uiDocxFixes =
        dm2.some((b) => b.t === "p" && b.align === "center" && b.runs.some((r) => (r.text || "").includes("表1")))
        && dm2.some((b) => b.t === "h" && b.level === 3 && b.align === "center")
        && dm2.some((b) => b.t === "mermaid" && (b.svg || "").includes("<svg") && (b.text || "").includes("flowchart") && (b.w || 0) > 0 && (b.h || 0) > 0)
        && dm2png.some((b) => b.t === "mermaid" && (b.img || "").startsWith("data:image/png") && b.w === 12 && b.h === 5)
        && dm2.some((b) => b.runs && b.runs.some((r) => r.img && r.img.startsWith("data:image/png")));
      while (state.tabs.length) closeTab(state.tabs[0].id);

      // ---- 嵌入媒体块（mdr-media：图片原图随文档保存）----
      {
        const mediaSrc = "# 媒体\n\n![x](mdr-media://abc123)\n\n<!-- mdr-media: {\"version\":1,\"items\":[{\"id\":\"abc123\",\"mime\":\"image/png\",\"data\":\"iVBORw0KGgo=\"}]} -->\n";
        const md = normalizeDoc({ path: "C:\\t\\m.md", name: "m.md", dir: "C:\\t", content: mediaSrc });
        results.mediaNormalize = !!md._media && !!md._media.abc123
          && md.content.includes("mdr-media://abc123") && md.content.indexOf("<!--") === -1;
        const ser = serializeDoc({ doc: md, rev: null });
        const md2 = normalizeDoc({ path: "C:\\t\\m.md", name: "m.md", dir: "C:\\t", content: ser });
        results.mediaRoundTrip = !!md2._media && !!md2._media.abc123 && md2.content === md.content;
        // 幂等：同一对象重复 normalize 不清空媒体（同进程重开 md 的回归）
        const mdDouble = normalizeDoc({ path: "C:\\t\\m.md", name: "m.md", dir: "C:\\t", content: mediaSrc });
        normalizeDoc(mdDouble);
        results.mediaIdempotent = !!mdDouble._media && !!mdDouble._media.abc123;
        // rev 块保持在媒体块之后（rev 正则锚定文末）
        const ser2 = serializeDoc({ doc: md2, rev: { revisions: [{ id: "r1", status: "pending", line: 1 }], comments: [] } });
        results.mediaRevOrder = ser2.indexOf("mdr-media:") < ser2.indexOf("```mdr-rev");
        const md3 = normalizeDoc({ path: "C:\\t\\m.md", name: "m.md", dir: "C:\\t", content: ser2 });
        results.mediaRevBoth = !!md3._media && !!md3._rev
          && md3.content.indexOf("<!--") === -1 && md3.content.indexOf("```mdr-rev") === -1;
        // 解析器钩子：mdr-media://id → 内存映射 data URL
        const prevDoc = state.doc;
        state.doc = md2;
        const mediaHtml = MDRender.parse(md2.content, {});
        state.doc = prevDoc;
        results.mediaResolve = mediaHtml.indexOf('src="data:image/png;base64,iVBORw0KGgo="') !== -1;
        // 旧附件式文档零影响
        const oldDoc = normalizeDoc({ path: "C:\\t\\o.md", name: "o.md", dir: "C:\\t", content: "![p](pic.png)\n" });
        results.mediaOldCompat = oldDoc._media === null && oldDoc.content === "![p](pic.png)\n";
        // 相对图片引用收集（排除 data/http/mdr-media/#）
        const rels = relImageRefs("![a](pic.png) ![b](data:image/png;base64,x) ![c](mdr-media://abc) ![d](https://x/y.png) ![e](sub/pic2.jpg)");
        results.mediaRelRefs = rels.length === 2 && rels[0] === "pic.png" && rels[1] === "sub/pic2.jpg";
        // 预览模式 Ctrl+V：图片嵌入并追加文末
        M.renderDoc({ path: "C:\\t\\pv.md", name: "pv.md", dir: "C:\\t", content: "# 预览粘贴\n\n正文。\n" });
        const dt2 = new DataTransfer();
        dt2.items.add(new File([new Uint8Array([137, 80, 78, 71])], "p.png", { type: "image/png" }));
        const ev2 = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(ev2, "clipboardData", { value: dt2 });
        document.body.dispatchEvent(ev2);
        await new Promise((r) => setTimeout(r, 400));
        const pvTab = currentTab();
        results.uiPreviewPasteImage = pvTab.doc.content.indexOf("mdr-media://") !== -1
          && !!pvTab.doc._media && Object.keys(pvTab.doc._media).length > 0;
        pvTab.savedContent = pvTab.doc.content;
        closeTab(pvTab.id);
      }

      // ---- 分段滑动窗口（>300KB 文档）----
      const bigSegSrc = Array.from({ length: 12000 }, (_, i) => `## 节 ${i}\n\n段落${i} **粗** *斜* \`code\`\n`).join("\n");
      M.renderDoc({ path: "C:\\t\\bigseg.md", name: "bigseg.md", dir: "C:\\t", content: bigSegSrc });
      const segInfo = M.segInfo();
      results.uiSegIndex = !!segInfo && segInfo.segments > 1;
      results.uiSegBounded = !!segInfo && segInfo.loaded > 0 && segInfo.loaded < segInfo.segments;
      results.uiSegWrappers = $("content").querySelectorAll(".seg").length === (segInfo ? segInfo.segments : -1);
      results.uiSegJump = M.jumpToLine(0) === true && !!$("content").querySelector('.seg[data-seg="0"]:not(.seg-ph)');
      results.uiSegToc = $("tocList").querySelectorAll(".toc-item").length > 0;
      M.doFind("段落5");
      results.uiSegFind = state.find.matches.length > 0 && $("content").querySelectorAll("mark.find-hl").length > 0;
      closeTab(state.activeTabId);
      }


      results.total = Object.keys(results).filter((k) => k !== "error").every((k) => results[k]) && !results.error;
    } catch (e) {
      results.error = String((e && e.stack) || e);
      results.total = false;
    }
    results.phase = isFinal ? "final" : "early";
    window.__SELFTEST__ = results;
    document.title = "SELFTEST:" + (results.total ? "PASS" : "FAIL");
    if (api() && api().report_selftest) {
      try { api().report_selftest(results); } catch (e) {}
    }
  }

  // Install self-test as early as possible.
  if (isSelfTest()) {
    document.addEventListener("DOMContentLoaded", () => {
      try { runSelfTest(false); } catch (e) {
        window.__SELFTEST__ = { error: String((e && e.stack) || e), total: false };
      }
    });
  }

  // pywebview injects the API asynchronously; wait for it before boot.
  window.addEventListener("pywebviewready", () => {
    try { boot(); } catch (e) { console.error("boot failed", e); }
    if (isSelfTest()) setTimeout(() => runSelfTest(true), 300);
  });

  // Fallback: no backend (plain browser) — still start the UI shell.
  setTimeout(() => {
    if (!api()) {
      try { boot(); } catch (e) {}
      const hint = document.querySelector(".drop-hint");
      if (hint) hint.textContent = "浏览器模式（无本地文件访问能力），请使用打包后的 EXE。";
    }
  }, 1200);
})();
