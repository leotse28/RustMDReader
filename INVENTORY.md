# MD Reader — Rust 移植契约清单（INVENTORY）

> 本文档是 Rust 版（本仓库）对 Python 版（`../md-reader`，pywebview + WebView2）
> 的移植依据。逐项核对，行为基准以 Python 版为准。
> 移植策略：**Web 前端（HTML/CSS/JS）原样复用** —— 渲染输出一致性由同一
> WebView2 引擎 + 同一份 markdown.js/app.js/mermaid-mini.js 构造性保证；
> Rust 重写的是 **宿主层**（窗口、桥接、文件系统、对话框、菜单、打印、自检）。

## 1. 入口与运行模式

| 模式 | 触发 | 行为 |
|---|---|---|
| 正常 | `mdreader [path]` | 打开窗口；path 可为文件或文件夹（"打开方式"/CLI），经 `take_startup_file` 消费一次 |
| 自检 | `mdreader --selftest` | 加载 UI（`#selftest=1`）→ 轮询 `window.__SELFTEST__`（仅接受 `phase === "final"`，100 次 × 150ms）→ 写 `selftest-result.json`（配置目录下，UTF-8 缩进 2）→ 关窗退出 |
| 配置目录 | — | 便携语义：EXE 旁（dev 时为工程根）；`mdreader.config.json` |
| 缓存清理 | 版本变更 / 自检 | 删除 `.webview-cache`；配置键 `assetVersion` 记录上次版本 |

## 2. 窗口

- 标题：`MD Reader {版本}`（Rust 版本线独立：CARGO_PKG_VERSION，起始 1.0.0）
- 尺寸：`cfg.width/height`（默认 1180×820），最小 720×520，背景 `#ffffff`，文本可选
- 菜单：**应用内 HTML 菜单栏**（`.menubar`，13px 字体、随主题配色；Rust 版自
  60b3116 起替代 muda 原生菜单——原生菜单字体取系统值不可调）。菜单结构同
  Python 版：文件/编辑/视图/帮助，动作统一派发 `window.__mdr.menu(action)`。
  - 文件：打开(Ctrl+O) file.open / 打开文件夹(Ctrl+Shift+O) file.openFolder / 新建(Ctrl+N) file.new / 保存(Ctrl+S) file.save / 另存为(Ctrl+Shift+S) file.saveAs / 关闭标签(Ctrl+W) file.closeTab / 退出 file.quit
  - 编辑：编辑预览切换(Ctrl+E) edit.toggleEdit / 查找(Ctrl+F) edit.find / 替换(Ctrl+H) edit.replace
  - 视图：侧栏(Ctrl+B) view.sidebar / 大纲(Ctrl+T) view.toc / 主题(Ctrl+D) view.theme / 放大(Ctrl+=) view.zoomIn / 缩小(Ctrl+-) view.zoomOut / 重置(Ctrl+0) view.zoomReset / 重载(F5) view.reload / 打印导出PDF(Ctrl+P) view.print
  - 帮助：关于 help.about
- 原生拖放：路径入队 + `window.__mdr.onExternalOpen([paths])` 推送（JS 另有 `take_dropped` 800ms 轮询兜底）

## 3. RPC 桥接面（21 方法，JS 侧 `window.pywebview.api.<method>(...)` → Promise）

| 方法 | 参数 | 返回 | 副作用 |
|---|---|---|---|
| get_config | — | cfg 对象 | — |
| set_config | patch 对象 | cfg | merge + 持久化 |
| get_version | — | `{name:"MD Reader", version}` | — |
| take_startup_file | — | null \| `{kind:"doc",path,name,dir,content,mtime}` \| `{kind:"folder",folder,name,items}` | 消费一次 |
| take_dropped | — | `[path...]` | 消费一次 |
| pick_file | — | doc \| null | 对话框（过滤器见 §5） |
| pick_folder | — | folder 树 \| null | 记 `lastFolder` |
| open_path | path | `{kind:"doc",...}` \| `{kind:"folder",...}` \| null | 目录→folder；文本扩展名→doc；否则 null |
| reload_doc | path | doc \| null | 同 _load_doc 副作用 |
| list_folder | folder | `{folder,name,items[]}` | items: `{type:"dir",name,path}` / `{type:"file",name,path,size}`；排序（目录优先→name.lower()）；跳过 `.` 开头；仅文本扩展名 |
| list_subfolder | folder | items[] | — |
| read_asset | base_dir, relative | `data:<mime>;base64,...` \| null | URL-decode；IMG_EXT 或 TEXT_EXT；≤25MB；svg→`image/svg+xml`，其余按 mimetypes |
| save_file | path, content | doc | **原子写 UTF-8 无 BOM**（`.tmp` + replace） |
| save_file_as | content, suggested_name | doc \| null | 另存对话框；无后缀补 `.md` |
| print_to_pdf | suggested_name | `{ok:true,path}` \| `{ok:false,error}`（取消=`"canceled"`） | 另存对话框 `PDF 文件 (*.pdf)|*.pdf`；WebView2 PrintToPdf：A4 8.27×11.69in、无页眉页脚、背景开、边距 0（版面由 CSS `@page { size:A4; margin:16mm 14mm }` 控制）；成功后系统打开文件 |
| quit_app | — | bool | 销毁窗口（WebView2 阻止脚本 window.close） |
| open_external | url | bool | 仅 http/https/mailto → 系统浏览器 |
| show_in_explorer | path | bool | 打开文件所在目录 |
| report_selftest | results | bool | 写 selftest-result.json + 0.4s 后关窗 |

`_load_doc` 副作用（open_path/reload_doc/pick_file/save_* 共用）：
`lastFile=path`；`recent` 去重后前插、截断 12；持久化配置。
返回 doc = `{path, name, dir, content, mtime}`。

## 4. 文件系统行为

- **编码链**（read_text_file）：`utf-8-sig → utf-8(严格) → gb18030 → utf-16 → latin-1 → utf-8(replace)`
- **TEXT_EXT**：md, markdown, mdown, mkd, mkdn, mdx, txt, text, rst
- **IMG_EXT**：png, jpg, jpeg, gif, svg, webp, bmp, ico, avif
- **配置默认**：theme=light, lastFile="", lastFolder="", recent=[], tabs=[], fontSize=16, width=1180, height=820, lineHeight=1.75, maxWidth=1280（旧值 860 自动迁移）, assetVersion
- 配置读写：JSON（ensure_ascii=false, indent=2）；读容忍 BOM；写经 `.tmp` + replace

## 5. 对话框过滤器

Python 版（受 pywebview 名称正则约束）：`Markdown Text (*.md;*.markdown;*.mdown;*.mkd;*.mkdn;*.mdx;*.txt;*.rst)` + `All Files (*.*)`。
Rust 版（rfd/Win32 原生格式）：`Markdown Text (*.md;*.markdown;*.mdown;*.mkd;*.mkdn;*.mdx;*.txt;*.rst)|*.md;*.markdown;*.mdown;*.mkd;*.mkdn;*.mdx;*.txt;*.rst|All Files (*.*)|*.*`。
**用户可见行为一致**（同样的扩展名组与默认项）。

## 6. 前端资产（原样复用，不移植不改写）

`web/`：index.html、css/style.css、js/markdown.js、js/app.js、js/mermaid-mini.js。
唯一新增：`web/js/pywebview-shim.js` —— 在 Rust 宿主注入的 `window.ipc.postMessage`
之上模拟 pywebview 的 `window.pywebview.api.*`（Promise 语义）与 `pywebviewready` 事件。
渲染管线（markdown.js → sanitizeHtml → miniTeX → MermaidMini）与 Python 版逐字节相同。

## 7. 已声明的行为差异（移植决策）

1. **版本线**：Rust 版独立从 1.0.0 起版（窗口标题体现）；功能集对齐 Python 1.9.1。
2. **菜单栏**：Rust 版用应用内 HTML 菜单栏（字体 13px 可控）；Python 版仍为原生菜单。动作派发管线相同。
2. **配置目录**：Rust 版固定 EXE 旁（便携语义统一）；Python 版 dev 时在工程根。
3. **对话框过滤器串格式**：pywebview 名称正则限制不复存在，rfd 用 Win32 原生格式（扩展名组一致）。
4. **自检关窗时机**：Python 版报告后延迟 0.4s 关窗；Rust 版写完结果即退出（仅影响 --selftest，结果文件内容同构）。
5. **webview 缓存**：Rust 版用自定义协议内联资产（无 HTTP 缓存层），`assetVersion` 清理逻辑保留但通常为空操作。

## 8. 一致性验收（parity）——已实施 ✓

- `parity/py_dump.py`：用 Python 版 Api（无窗口模式，配置重定向临时目录）对
  `../md-reader/samples/edge/` 全样例产出 `open_path`/`list_folder`/`read_asset`/
  `take_startup_file`/`take_dropped` 结果 → `parity/expected.json`（mtime 除外，键排序）。
- `cargo test`（src/tests_parity.rs）：Rust 桥接对同一样例逐字段一致；
  并校验 `web/` 资产与 Python 版逐字节一致。
- 校验过程中发现并修复：`norm_path` 按字节迭代导致 UTF-8 中文路径腐蚀
  （改为按字符迭代 + UNC 前缀保留）。

## 12. 单实例与批量打开（v1.0.1）

- 资源管理器多选 md 文件"打开方式"时，Windows 会为每个文件启动一个进程。
- Rust 版实现单实例：首实例监听 127.0.0.1:6373（纯 std TCP）；后续实例把启动文件路径转发给首实例后立即退出（exit 0，无窗口闪烁）。
- 首实例收到路径后复用拖放通路（Uev::Drop → onExternalOpen），逐文件 openInTab 开成多标签；同时置前已最小化的窗口（Uev::Focus → set_minimized(false)+set_focus()）。
- onExternalOpen 由"只开第一个文件"改为逐文件开标签（拖放多文件同样受益）；单批多文件时第一个文件保持激活。
- open_paths 队列由覆盖改为追加，避免 800ms 轮询窗口内两批转发相互覆盖丢路径。
- --selftest 不参与单实例（并行自检互不干扰）。
- 行为差异：Python 版无单实例转发（每进程独立窗口）；JS 层多标签打开两版一致。

## 13. 编辑模式换行与预览跟随（v1.0.2）

- 编辑器 textarea 由 white-space:pre 改为 pre-wrap + overflow-wrap:break-word：长行在窗格内自动折行，不再横向溢出（index.html 同步移除 wrap="off"）。
- 行号栏对齐：textarea 软换行后一个逻辑行占多个可视行，行号栏按"每逻辑行一个 .gline 块"渲染，块高 = 该行折行高度。测量用 Canvas 逐字符贪心折行模拟（等宽字体、字符宽度缓存、行尾空格悬挂、tab-size 4），不依赖 DOM 布局；并以 textarea 实际内容高（scrollHeight-内边距）做 ±80px 宽度校准，消除模拟与浏览器折行规则的系统性 ±1 行偏差。
- 布局安定：输入处理器内的首次测量可能基于过渡布局（滚动条出现改变排版宽度），rAF 下一帧复查 clientWidth 变化并重测（收敛即停）。
- 预览跟随：markdown.js 顶层块注入 data-src-line（0 基源行锚点，跟踪参考链接剔除后的原始行号；锚点注入必须捕获完整标签名，否则产出 <h data-src-line="0"2 这类坏标签）；app.js caretLine() 计算光标逻辑行，syncPreviewToCaret() 将光标所在块滚到预览视口上部 1/4 处（临时切 scroll-behavior:auto 即时定位，规避 .reader 的 smooth 动画）；document selectionchange 经 rAF 合并触发，实时重渲染后同步跟随。
- 自检新增：uiEditorSoftWrap（无横向溢出）、uiGutterWrapAlign（行号栏总高=内容高 ±8px 且块数=逻辑行数）、uiGutterFirstLine（首块高=行高）、uiPreviewFollow（光标跳转后预览滚动到位且目标块可见，末节按 maxScroll 钳制断言）。
- 反向同步：编辑模式下滚动预览，编辑器跟随。updateEditorGutter 顺带产出 gutterPrefix（逐逻辑行高度前缀和），syncEditorToPreview() 将预览视口上部 1/4 处的块映射回源行，编辑器 scrollTop = 前缀和[行] - 0.25×视口高；reader 滚动事件经 rAF 合并触发。与正向同步互锁：syncPreviewToCaret 滚动预览后 150ms 内抑制反向同步（previewScrollLockUntil），防止循环触发。
- 关键修复：style.css 的 prefers-reduced-motion 块原用 transition-duration:.01ms——0.01ms 仍是真实过渡（异步生效），叠加 transition-property 默认值 all，导致全局所有样式变更后的同步读取拿到过渡起始值（本次排查中表现为分栏宽度/margin-left"冻结"在旧值的假象）。改为 0s 后立即生效，无障碍意图不变。此为多个"布局冻结"怪象的共同根因。
- 两版 JS 资产字节一致，Python 版同样获得换行与跟随能力。

## 14. 追踪编辑 + 快捷键设置 + 侧栏边缘箭头（v1.0.3）

设计文档：docs/superpowers/specs/2026-11-16-tracking-edit-design.md（方案 A）。
- 追踪编辑：阅读模式下点击任一顶层块（data-src-line 锚点），该块以悬浮层在原位附近弹出编辑 Markdown 源码。reader 事件委托用 capture 阶段拦截（块内链接/图片/复选框点击一律转为编辑）；源码区间 = [本块起始行, 下一锚点行-1] 再去尾部空行（分隔空行不在区间内，splice 回写天然保留）；保存 = 行区间拼接回 tab.doc.content + 捕获恢复 reader.scrollTop + 整篇重渲染（锚点自动重算），追踪模式保持开启；清空文本 = 删除该块。遮罩（拦截滚轮防滚动）点击 / Esc = 保存并关闭（Notion 风格）；取消按钮丢弃。单会话：开新会话自动提交旧会话。互斥：进 Ctrl+E 编辑模式先提交并关追踪；打印 / Ctrl+S / 切标签前先提交；重载丢弃。
- 快捷键设置：setupKeyboard 的硬编码 if/else 链重构为命令注册表 COMMANDS（20 条，id/label/def/run），keydown → comboOf 归一化（"Ctrl+Shift+E" 格式，"+" 归一为 "="）→ keyOf 查表（cfg.shortcuts 扁平 map 仅存覆盖项，Rust 端无模式 JSON 零改动）。设置对话框（帮助菜单）：逐命令修改（capture 阶段拦截录入，Esc 取消，Backspace 恢复默认）、冲突检测拒绝、全部恢复默认；文本框内无修饰键按键不触发命令（兼容单键绑定）。菜单 <kbd> 与工具栏 title 由 refreshShortcutHints() 同步刷新。
- 侧栏边缘箭头：#sidebarEdge 挂 .layout（隐藏时 sidebar 是负 margin+透明，不能放其内部），贴侧栏右缘垂直居中，隐藏态停在屏幕左缘、chevron 旋转 180°，left 过渡与侧栏 .22s 动画同步。
- 踩坑：__MDR__ 导出对象引用 COMMANDS（const），而 COMMANDS 声明在文件后部——TDZ ReferenceError 使 app.js 整体加载失败（无 __MDR__、无自检、宿主事件循环卡死）；已把 COMMANDS 移至 state 声明后。selftest 断言注意 cfg.shortcuts 是扁平 map（键 = 命令 id 整串，如 "view.theme"），不是嵌套对象；selftest 开头清空 shortcuts 保证跨轮确定性。
- 自检新增：uiTrackToggle/uiTrackAnchorFound/uiTrackLayerOpens/uiTrackSave/uiTrackDirty/uiTrackEscCommit/uiTrackCancel/uiTrackSingleSession/uiTrackMutex/uiTrackOff、uiScDialog/uiScCapture/uiScNewKeyWorks/uiScOldKeyDead/uiScConflict/uiScResetAll/uiScClose、uiSidebarEdge/uiSidebarEdgeHide/uiSidebarEdgeShow。CDP 可视化验证三张截图（悬浮层+遮罩、保存后原位更新、设置对话框）。
- 悬浮层尺寸可调：宽高分别 ≥ 窗口对应维度的 trackLayerPct%（默认 45，头部 −/＋ 调节，步进 5%，钳制 20–90，cfg.trackLayerPct 持久化，当前会话即时生效）；宽度仍取 max(块宽, 占比宽) 并钳制视口，top 按 minH 钳制保证层不溢出。selftest：uiTrackLayerSize/uiTrackLayerSizeAdjust/uiTrackLayerSizeRestore（测试开头重置持久化占比）。
- 两版 JS 资产字节一致，Python 版同样获得三项能力。

## 15. 修订/批注模式（v1.1.0）

设计文档：docs/superpowers/specs/2026-11-18-revision-comment-design.md（方案 A：块级源码对 + 渲染期标记注入）。
- 数据模型：侧车文件 `<doc>.md.rev.json` 与 md 同目录，`{version:1, revisions:[{id,line,oldSrc,newSrc,author,time,status:"pending"}], comments:[{id,line,quote,resolved,author,time,replies:[{author,time,text}]}]}`；按标签页挂 tab.rev，activateTab 异步加载、变更 500ms 防抖写盘、closeTab flush；读取失败/损坏静默降级为内存态。桥接：Rust bridge.rs read_sidecar/write_sidecar（原子写，复用 fsops::save_file）+ **pywebview-shim.js 的 METHODS 白名单必须同步加方法名**（shim 是显式方法表，漏加则 api().write_sidecar 为 undefined、调用抛错被 try/catch 静默吞掉——侧车永不落盘且无任何报错）；Python 版 pywebview 自动暴露无需登记。
- 修订入口：edit.revise 命令（默认 Ctrl+Shift+R，工具栏 btnRev + 编辑菜单）；开启时自动进入追踪模式（layout.revising+tracking 双类），浮层保存按钮变「保存修订」、头部出现「＋ 批注」。修订模式下追踪会话保存不改正文，而是 createOrUpdateRevision：diff(oldSrc,newSrc) 生成待审修订；同块再改保持 oldSrc 恒定只更新 newSrc（会话预填 newSrc 继续编辑）；无变化不创建。
- diff 引擎：tokenizeSrc（CJK 单字/ASCII 词/空白/其他字符）→ diffTokens（首尾截断 + LCS DP，Uint16Array，N*M>4e6 整体替换兜底）→ mergeOps；结构块（空行/栅栏/表格）退化为行级「删除行置顶伪块 + 空行分隔 + 保留行」模式。ins/del op 不得跨行（marked 源按行解析），跨行 op 拆成逐行标记、换行以 eq 承载。
- 渲染注入：markdown.js parseBlocks 钩子——revMap[锚点行] 存在且锚点处内容仍等于 oldSrc 时，整块替换为 marked 源码渲染；**ins/del 标签用 \uE000n\uE001 私有区哨兵顶替，块级解析+净化完成后还原**（勿用 \u0000n\u0000——与 markdown.js 自身 code/math stash 的占位符格式冲突，会被其还原步骤消费成 "undefined" 字面量）。ins/del 文本在 app.js buildMarkedSrc 内预转义（revEsc）——还原后不再经过任何转义层，用户源码中的 <script> 等保持字面显示。
- 接受/拒绝：acceptRevision 校验锚点处仍是 oldSrc（漂移则丢弃并 toast），splice 回正文 + delta 平移更大行号的修订/批注锚点；拒绝仅移除记录。审阅窗格（侧栏第 4 页签）：统计行 + 全部接受/拒绝 + 修订/批注列表（点击跳转源块）+ 已解决分组。
- 批注：追踪会话中「＋ 批注」按块锚定（quote 取原文首行 ≤40 字）；角标（cmt-badge 序号气泡）挂块右上，点击开线程浮层（回复/解决/重开/删除）；**追踪模式 capture 拦截器必须放行 .cmt-badge 与 #cmtPop 的点击**（否则角标点击被转成块编辑、线程浮层打不开）。
- 踩坑（三个连环）：① 段落渲染器按安全策略把内联 HTML 一律转义为字面文本，ins/del 需走哨兵通道（见上）；② **CRLF 文档的行尾 \r 污染整条管线**——parse 内部规范化 \r\n→\n 而 rev.oldSrc 带 \r，锚点比对永远失配；\r 规范化成 \n 又使 oldLineCount 虚增 1 行，钩子吞掉后续空行导致锚点漂移。根修：app.js normalizeDoc 在 renderDoc/activateTab 入口把 doc.content 统一为 LF（保存随之落盘 LF）；③ 自检轮询竞态——main.rs 原逻辑对 evaluate 返回的任何非空串（含页面未就绪时的错误串）直接落盘退出，导致 final 结果偶发丢失；已加固为仅接受解析出 phase=final 的 JSON，其余继续轮询至 100 次超时兜底。
- 自检新增：uiRevToggle/uiRevSaveLabel/uiRevSaveCreatesRevision/uiRevMarkedRender/uiRevPrefill/uiRevUpdateSameBlock/uiCmtAdd/uiCmtReply/uiCmtResolve/uiRevAccept（含锚点平移断言）/uiRevReject/uiRevPane/uiCmtDelete/uiRevOff。Node 渲染/数学测试的 14 处字面量断言（`<blockquote>`、`/<p>/g` 等）同步改为属性容忍模式（`/<blockquote[\s>]/` 等）——v1.0.2 锚点功能给块元素加 data-src-line 后这些断言就已失效，本次一并修正。CDP 实机验证：修订标记渲染、角标线程浮层、审阅窗格、接受后正文更新、侧车 JSON 落盘（revisions/comments 字段齐全）。
- 版本纪律：Cargo.toml 1.0.x → 1.1.0（功能位），APP_VERSION 随 CARGO_PKG_VERSION，assetVersion 缓存清理自动生效；Python 版 APP_VERSION 1.9.1 → 1.9.2。两版 JS 资产字节一致，Python 版同样获得修订/批注能力。

## 16. 嵌套结构追踪伪锚点修复 + 自检框架加固（v1.1.1）

- **伪锚点 bug（用户报告：嵌套结构点击内层打开错误块）**：renderBlocksBody 对列表项内嵌套内容调用顶层 parse()，后者重建从 0 重编的 srcMap——嵌套块拿到 item 相对伪锚点（data-src-line="0" 指向条目首行而非文档行）。点击内层 → closest("[data-src-line]") 命中伪锚点 → 会话区间映射到文档第 1 行（显示 H1 源码），**保存会把编辑内容 splice 到文档头部破坏正文**。修复：parse(md, { noAnchors: true }) 禁用锚点注入，三处嵌套调用（松散项/尾段/整块）全部传入；点击内层时 closest 上溯到最外层真实锚点块，编辑整块（与顶层列表行为一致）。自检新增 uiTrackNestedNoFakeAnchor/uiTrackNestedResolvesOuter（松散列表 + 嵌套引用文档，断言内层无伪锚点、会话解析到外层块、保存后文档头部完好）。
- **自检框架两处加固（间歇性"只有 early 结果"的元凶）**：① bridge.rs report_selftest 原本对每次写盘（含 early 阶段）都安排 400ms 后发 Uev::Quit——early 写盘 + 400ms 常在 final 阶段（pywebviewready+300ms+套件 ≈ 1.1–1.6s）完成前到达，应用被提前杀掉；改为仅 final 结果触发退出兜底。② 自检期间收到杂散 Quit（快捷键路径误触 view.quit）不再退出——退出权威 = 轮询 final 结果 + 100 次超时兜底；main.rs 轮询同时改为接受任意阶段快照（last_snapshot），Quit/窗口关闭/超时三条非正常退出路径统一落盘诊断结果（含 JS 侧 results.progress 面包屑：final-start/tracking/nested-track/revision/shortcuts/sidebar-edge）。加固后 8/8 稳定全绿。
- 版本 1.1.0 → 1.1.1（修复位）。两版 JS 资产字节一致。

## 17. 修订数据嵌入 md + Word 式侧边批注栏（v1.2.0）

- **存储格式变更（用户反馈：侧车 .json 文件烦扰）**：修订/批注数据不再写 `<doc>.md.rev.json` 侧车，改为以 ```` ```mdr-rev ```` 围栏代码块嵌入 md 文件末尾（`{"version":1,"revisions":[...],"comments":[...]}`）。识别规则从严：lang 恰为 `mdr-rev` 且位于文件末尾（MDR_REV_FENCE_RE）才剥离装入 `doc._rev`；JSON 损坏 → 当普通代码块原样渲染；用户把块移到文件中部 → 不识别，保存时在末尾追加新块。**无数据不写块**（干净文件保持干净）。生命周期：normalizeDoc（openInTab 统一入口，覆盖拖放/命令行/会话恢复/自检全部创建路径）剥离 + LF 规范化；serializeDoc(tab) 为所有保存路径唯一出口（saveActive/saveActiveAs/writeTabRev）；loadTabRev 优先级 = doc._rev > 旧侧车兜底（迁移）；writeTabRev = save_file(serializeDoc) + remove_sidecar（清理旧 json）。桥接新增 remove_sidecar（Rust/Python/shim 三端）；read_sidecar 容忍 UTF-8 BOM（手工编辑场景，与 Python utf-8-sig 哲学一致）。
- **Word 式侧边批注栏（用户反馈：标记显示不直观）**：删除 v1.1.0 的审阅侧栏页签 + cmtPop 浮层 + cmt-badge 角标，改为 `#revMargin` 绝对定位于 `#reader` 内（随内容滚动），left = 内容列右缘 + 24（窄窗钳到 clientWidth-296 覆盖内容边）；卡片 top = 锚点块相对偏移 - margin.offsetTop + 碰撞下推。锚点块高亮 `.rev-host`（红，待审修订）/`.cmt-host`（黄，批注）/`.rev-flash`（点击卡片跳转闪烁）；卡片含修订 diff 预览 + 接受/拒绝、批注引用 + 解决/删除 + 回复线程。`view.markup` 命令（Ctrl+Shift+M，工具栏 btnMarkup）开关批注栏（cfg.showMarkup 持久化）；打印时批注栏隐藏。applyRevHosts 跳过已解决批注；renderRevMargin 先同步锚点高亮再渲染卡片（唯一 UI 同步点）；applyZoom/窗口 resize/图片加载后触发 positionRevMargin 重排。
- **CDP 实机验证**：旧 .rev.json 迁移（批注装入 + 卡片渲染 + 锚点高亮）→ 新增批注 → 500ms 防抖后磁盘 md 末尾出现嵌入块且旧 json 已删 → 重载后块剥离、批注栏完整还原（截图存档）。自检改写：uiMarginCards/uiEmbedRoundtrip/uiEmbedStrip 取代 uiRevPane，uiCmt* 走 .cmt-host；8/8 稳定全绿。
- 版本 1.1.1 → 1.2.0（次版本位：存储格式变更 + UI 重构）；Python 版 APP_VERSION 1.9.2 → 1.9.3。

## 18. 查找计数/跳转修复 + Ctrl+Z 撤消（v1.3.0）

- **"找到 N 个却看不到"（用户报告）**：doFind 的 TreeWalker 只排除 .mermaid-svg，不排除 mermaid 源码 `<pre class="mermaid-src" hidden>`（MermaidMini 渲染成功时源码隐藏、失败才 fallback 显示）与 .code-copy 按钮文本——搜索词命中图表源码时计入不可见匹配，计数虚高且跳转落到隐藏节点上毫无反应。修复：过滤器改为 `p.closest("[hidden], .mermaid-svg, .code-copy, script, style, template, noscript")` 一并排除。
- **"按下一个不跳转"（用户报告，两处根因）**：① 上条的隐藏匹配——跳转 scrollIntoView 到隐藏 mark 无视觉效果；② 输入防抖竞态——findInput 有 200ms 防抖，输入后立刻按 Enter/点"下一个"会用上一轮查询的旧匹配。修复：findStep 入口先比对 `$("findInput").value.trim() !== state.find.q`，未定稿先重查；另加失联标记防御——正文重渲染（主题切换/异步图渲染）会使旧 mark 脱离文档（isConnected=false），findStep 检测到即整轮重建后再步进。
- **replaceOne 对齐修复**：doFind 排除隐藏源码后，replaceNthInSource 若仍按全文计数会错位（DOM 第 n 处 ≠ 源第 n 处）。新增 maskRenderedMermaid：把"渲染成功"的 ```mermaid 围栏内部文本替换为等长 \u0000 占位（MermaidMini.render 判定，与 DOM 侧过滤完全对齐），偏移不变、替换仍落在原串；replaceAll 保持全文替换（图表源码属文档内容，替换后重渲染自动生效）。
- **Ctrl+Z 撤消（新功能，最多 10 步）**：内容级撤消栈 state.undo（UNDO_MAX=10，超出 shift 最旧）。pushUndo 在任何改动 tab.doc.content 的操作前快照（按 tabId 定位，未命名临时文档同样可撤消）；800ms 内同标签连续变更合并为一步（编辑器逐键输入不刷爆栈，停顿即分步）。接入点：replaceOne/replaceAll/acceptRevision（acceptAll 循环内自然合并为一步）/追踪直接编辑/编辑器 textarea input。performUndo 弹栈恢复：标签已关闭则跳过该步；后台标签先 activateTab（内部重渲染+同步编辑器），当前标签直接渲染并同步 editor.value；toast 显示撤消的操作名。注册为 COMMANDS edit.undo（默认 Ctrl+Z，可在快捷键设置中改键；textarea 内 Ctrl+Z 也走应用级撤消——程序化设 value 会清空原生撤消栈，应用级才是可靠路径）。
- 自检新增 5 项：uiFindHiddenSkip（mermaid 源码不计入，1/1 而非 2/2）、uiFindStaleRefind（mark 脱离后 findStep 重建）、uiUndoPrep/uiUndoRestore（替换→撤消恢复原文）、uiUndoCap（Date.now 注入拉开间隔绕过合并窗口，12 步压栈后栈深=10）。CDP 实机验证：含 mermaid 图文档搜索计数排除隐藏源码、跳转可见；replaceAll→Ctrl+Z 恢复；编辑模式输入→Ctrl+Z 恢复且编辑器同步。
- 版本 1.2.0 → 1.3.0（次版本位：新增撤消功能）；Python 版 APP_VERSION 1.9.3 → 1.9.4。

## 19. mermaid 源码参与检索（v1.3.1，用户反馈反转 v1.3.0 的排除策略）

- **需求变更**：用户需要 Ctrl+F/Ctrl+H 能检索到 mermaid 图表源码中的字符。v1.3.0 将 `.mermaid-src[hidden]` 排除出检索是为了修"计数虚高却看不见"，本版改为"计入 + 按需展开"两全方案：doFind 过滤器从 `[hidden]` 改为 `[hidden]:not(.mermaid-src)`（源码计入，其余隐藏文本仍排除；.mermaid-svg 内部文字仍排除——它是源码的视觉重复，避免同一逻辑文本双计）。
- **按需展开/自动收回**：highlightCurrentFind 先 collapseFindReveals() 收回上一轮展开，再判断当前命中——mark 在隐藏 mermaid-src 内且块有渲染成功的 SVG 时，移除 hidden 并打 data-find-reveal 标记，然后 scrollIntoView（先展开后滚动保证有布局可定位）；跳离该命中或关闭查找栏（clearFindMarks → collapseFindReveals）自动收回。fallback 显示源码的块（渲染失败）不受影响。
- **replaceOne 对齐还原**：DOM 检索已包含 mermaid 源码，replaceNthInSource 删除 v1.3.0 的 maskRenderedMermaid 屏蔽逻辑，直接按源串计数即与当前高亮对齐；替换图内文本后重渲染，SVG 自动更新。replaceAll 行为不变（全文替换本就含源码）。
- 自检 uiFindHiddenSkip 改写为 uiFindMermaidCount（2/2 含图内命中）/uiFindMermaidReveal（步进到图内命中源码展开）/uiFindMermaidCollapse（关闭查找后收回）。CDP 实机验证：含图文档搜索 1/3（正文×2+图内×1）、步进到图内命中源码展开且高亮可见、跳离/关闭自动收回。
- 版本 1.3.0 → 1.3.1（修复位：检索策略修正）；Python 版 APP_VERSION 1.9.4 → 1.9.5。

## 20. miniTeX 补 \binom/\underbrace + 标签页拖拽排序（v1.4.0）

- **LaTeX 渲染缺口（用户截图报告）**：`\binom{k+m-1}{m-1}` 与 `\underbrace{...}_{标签}` 在 miniTeX 兜底下输出字面命令名（`\binomk+m-1m-1`）。新增三个命令：binom/dbinom/tbinom → `.mx-binom`（大括号 + mx-bstack 上下两行堆叠）；underbrace → `.mx-brace`（主体 + 可伸缩 brace 线 + 下方标签，命令内直接吃掉紧随的 `_{标签}`，无标签还原位置交回主循环）；overbrace → 同构（标签在上）。brace 线用 border 实现随内容伸缩（Unicode ⏟ 不随宽度拉伸故弃用）。CSS 追加 mx-binom/mx-bpar/mx-bstack/mx-brow/mx-brace 系列。
- **标签页拖拽排序（用户需求）**：renderTabs 给 .tab 加 draggable + data-tab-id；bindTabDnD 以 HTML5 DnD 事件委托到 #tabs 容器（renderTabs 重建元素无需重绑）——dragover 按鼠标相对目标中点决定插入前/后（box-shadow 指示线 drag-ind-before/after），drop 时 splice 取出再按目标新下标插回（目标已消失放回原位），renderTabs + saveSessionDebounced 持久化（会话恢复顺序随新序）；dragend 清理状态。激活态不随拖拽变化。
- 测试：md_math_test.js 新增 9 断言（29→38：binom 结构/内容分组/括号、underbrace 结构/标签在下/标签内下标、overbrace 结构/标签内容、无标签不报错；文本断言用剥标签比对，因变量被 `<i class="mx-var">` 包裹）；自检新增 uiTabDragIndicator/uiTabDragReorder/uiTabDragAfter（合成 DragEvent 验证指示线、前插/后插与激活态不变）。CDP 实机验证：用户原始公式（binom 高括号堆叠、underbrace 标签下置）渲染正确、无字面残留。
- 版本 1.3.1 → 1.4.0（次版本位：新增拖拽排序功能）；Python 版 APP_VERSION 1.9.5 → 1.9.6。

## 21. 追踪编辑块内文字大小调节（v1.5.0）

- **需求（用户反馈：追踪模式下块内文字太小，不易看不易编辑）**：追踪编辑悬浮层头部原有 "− 45% +" 只调编辑层占窗口的尺寸，textarea 字号固定 13px。新增独立文字大小控件组 "A− 13px A＋"（trackFontDown/trackFontLabel/trackFontUp），与层尺寸控件并列。
- **实现**：trackFontSize()（cfg.trackFontSize 持久化，钳制 11–30px，默认 13）+ applyTrackFontSize()（写 trackText.style.fontSize + 标签）+ adjustTrackFontSize(±1px)；openTrackSession 时应用（跨会话/跨启动保持）；bindTracking 绑定按钮。CSS：.track-size button 由固定 width:20px 改为 min-width:20px + padding 0 3px（容纳 "A−/A＋" 两字符）。
- 自检新增 uiTrackFontAdjust/uiTrackFontRestore（先置 state.cfg.trackFontSize = null 保证确定性：默认 13 → A+ 后 14px 且 style/cfg 同步 → A− 还原 13px）。CDP 实机验证：打开会话默认应用 13px，连点 5 次 A+ 后标签/样式/配置均为 18px，截图确认文字明显放大。
- 版本 1.4.0 → 1.5.0（次版本位：新增字号调节功能）；Python 版 APP_VERSION 1.9.6 → 1.9.7。

## 22. 滚动条加粗（v1.5.1）

- **需求（用户反馈：滚动条太细不易点中）**：全局 webkit 滚动条由轨道 14px/拇指透明边 4px（可见 6px）调整为轨道 16px/边 3px（可见 10px），圆角 8px 与悬浮式样式不变，明暗两套 --scroll-thumb 变量不变。编辑器行号栏有 rAF 复查补偿，滚动条宽度变化自洽；阅读区内容列宽由 --content-max 控制，不受影响。另新增面向零基础用户的《MD-Reader-使用说明书.md》（docs/，已用本应用实测渲染）。
- 版本 1.5.0 → 1.5.1（修复位：UI 微调）；Python 版 APP_VERSION 1.9.7 → 1.9.8。

## 23. 格式化工具栏 + 打印导出修复（v1.6.0）

- **前置变更：Python 版废弃（用户确认）**。`../md-reader` 仓库已从磁盘消失，parity 测试（tests_parity.rs + parity/ 基线）失去对照物且 cargo test 失败；经用户确认 Python 版不再维护，删除 tests_parity.rs 与 parity/ 目录，cargo test 12 → 11 项全绿。此后仅维护 Rust 版，web 资产无需同步，Python APP_VERSION 不再联动。随 Python 仓库一并消失的还有外部 Node 测试（md_render/math/mermaid_test.js），渲染断言由内置自检承担。
- **① 格式化工具栏（用户需求：编辑/追踪模式手写 Markdown 标记太麻烦）**：编辑窗格顶部与追踪悬浮层头部下方各一条 .fmt-bar（buildFmtBar 共用构建，13 个动作按钮 + 分隔线）：加粗/斜体/删除线/行内代码（选区包裹，已包裹则剥除）、H2/引用/无序/有序列表（行前缀，全带则剥除，有序列表自动编号）、链接（[文本](https://) 并选中地址段）、图片（桥接 pick_image 选文件，文档目录内转相对路径正斜杠）、居中（:::center 容器，切换）、表格模板、代码块围栏（切换）。所有动作完成后派发 input 事件——编辑器侧自动接入撤消栈与实时预览，追踪层保存时统一写回。
- **② 居中语法**：markdown.js 新增 `:::center … :::` 围栏容器（递归 parseBlocks 解析内部 Markdown，包 .md-center div；未闭合按普通段落字面显示）；段落终止与引用惰性续行正则补 `:::`。CSS .md-center { text-align:center }。
- **③ 打印修复（用户反馈：PDF 里混入文件/编辑菜单；超大 mermaid 溢出成空白页）**：@media print 隐藏清单补全 .menubar（根因——此前只藏了 .titlebar）/.track-mask/.track-layer/.fmt-bar/.modal-mask/.code-head；mermaid 打印适配——缩放功能会给 SVG 写内联 width/max-width:none，打印规则以 !important 强制回 auto 并钳制 max-width:100%/max-height:23cm，.mermaid-block break-inside:avoid 防拦腰分页。
- **④ 自检挂死修复（本次发现的上代隐患）**：main.rs 事件循环此前在每个事件开头 ControlFlow::Wait，会取消已排期的 150ms 自检轮询 WaitUntil——套件尾部的桥接回包一旦落在「最后一次轮询后、final 写出前」的窗口，轮询停摆且 report_selftest 的 400ms Quit 因 final_written=false 被忽略 → 挂死。修复：自检模式下任何事件处理后保持 WaitUntil(next_poll) 节拍。
- **⑤ 桥接**：bridge.rs 新增 pick_image（图片选择对话框，只返回路径不打开文档；UI_METHODS 登记）；pywebview-shim.js METHODS 白名单同步。
- 自检新增 15 项：uiFmtBarBuilt/uiFmtBold/uiFmtBoldToggle/uiFmtH2/uiFmtOl/uiFmtOlToggle/uiFmtCenterRender/uiFmtCenterToggle/uiFmtLink/uiFmtTable/uiFmtBtnClick/uiFmtUndo（拨老时间戳强制独立成栈）/uiFmtTrack/uiPrintMenubarCss/uiPrintMermaidCss。
- CDP 实机验证：编辑模式加粗/删除线即点即生效且预览同步；追踪层 13 按钮可用、code/center 动作正确；导出 PDF 经 pypdf 提取——正文/居中块/12 个流程图节点全在、单页无溢出、无任何菜单文字、MERMAID 语言标签已隐藏。
- 版本 1.5.1 → 1.6.0（次版本位：新增格式化工具栏与居中语法）。

## 24. 追踪内撤消 + 最大化启动 + PDF 灰尾修复 + DOCX 导出（v1.7.0）

- **① 追踪会话内撤消（用户反馈：追踪模式下 Ctrl+Z 撤的是正文不是会话内编辑）**：trackSession 增加会话级撤消栈（undo/prevValue），trackText 的 input 监听在任何改动（键入/格式化工具栏/程序化）前快照改动前内容（800ms 合并、相同快照不重复压栈、上限 UNDO_MAX）；performTrackUndo() 只回退 textarea 不动正文，栈空提示"已撤消到块初始内容"；COMMANDS edit.undo 分流——有追踪会话时优先会话内撤消。自检 uiTrackUndo/uiTrackUndoIsolated/uiTrackUndoPrep/uiTrackUndoFmt。
- **② 默认最大化启动（用户要求）**：WindowBuilder 加 with_maximized(true)；退出时的尺寸保存逻辑保留不变。
- **③ PDF 尾页灰色区域（用户反馈）**：根因是 body 背景 --bg（浅灰 #f5f5f7）——打印时内容区以下露出 body 底色。@media print 强制 html/body 背景 #fff、.layout 透明。Edge 打开导出 PDF 目视确认尾页纯白。
- **④ 导出 DOCX（用户需求）**：新增 docx_export.rs（docx-rs 0.4）——前端 buildDocxModel() 遍历渲染 DOM 生成块级 JSON 模型（标题/段落 runs/列表(嵌套层级+任务复选框前缀)/引用/代码/表格/图片路径+尺寸/居中），Rust 侧映射为 OOXML：Heading1-6 样式、项目符号与数字编号（各 3 层缩进）、超链接（HyperlinkType::External）、Consolas 代码块（换行用 BreakType::TextWrapping）、Table+set_grid、图片 Pic 嵌入（file:/// 前缀剥离、最大宽 600px 等比缩放、缺失降级占位文本）、mermaid 图以源码块导出。桥接 export_docx（SaveFileDialog 默认文档名 → 生成 → rundll32 打开，与 print_to_pdf 行为一致）；UI_METHODS 与 pywebview-shim 白名单登记；视图菜单新增"导出 DOCX…"（COMMANDS view.exportDocx，无快捷键）。自检 uiDocxModel/uiExportDocxBridge。
- **实机验证**：docx-test.md（标题/粗斜删混排/链接/嵌套列表/有序列表/引用/居中/表格/代码块/hr）导出后 Word 打开正常；python zipfile 校验 document.xml——Heading1/2、`<w:b />`/`<w:i />`/`<w:strike />`、hyperlink 元素+rels 目标、`<w:tbl>`、numId 编号引用、center 对齐、Consolas 全部 PASS；print-test.pdf 重导出 pypdf 校验内容完整。
- 版本 1.6.0 → 1.7.0（次版本位：新增 DOCX 导出功能）。

## 25. 导出入口归位"文件"菜单 + 导出 DOCX 点击无效修复（v1.7.1）

- **① 导出入口移到"文件"菜单（用户反馈：导出应在文件栏下）**：文件菜单在"另存为"后新增分组——打印 / 导出 PDF（Ctrl+P）与导出 DOCX…；视图菜单移除这两项（视图菜单只留侧栏/大纲/主题/缩放/重新加载）。命令 id 同步语义化：view.print → file.print、view.exportDocx → file.exportDocx（含 COMMANDS、菜单 data-action、菜单分发 switch、工具栏 title 映射）。
- **② 导出 DOCX 点击无效根因（用户反馈）**：应用内菜单栏的条目点击统一走 `window.__mdr.menu(action)` 硬编码 switch，v1.7.0 只在 COMMANDS 注册了 view.exportDocx，switch 里没有对应 case → 点击被静默忽略。补 `case "file.exportDocx": doExportDocx()`（顺带 file.print 同步改名）。
- 自检新增 uiExportDocxMenu：monkey-patch 桥接方法后真实派发"文件菜单打开 → 点击导出 DOCX 条目"事件，断言桥接被调用且菜单关闭。
- 实机验证：文件菜单结构正确（打开/保存/导出分组）；真实鼠标点击"文件 → 导出 DOCX…"弹出"导出 DOCX"保存对话框（预填 docx-test.docx、类型 Word 文档）。
- 版本 1.7.0 → 1.7.1（修订位：缺陷修复）。

## 26. 真实专利交底书 DOCX 导出五项缺陷修复（v1.7.2）

用户以真实文档（约 3 万字专利交底书：9 个 `<center>` 题注、2 个 `<h3 align="center">`、PNG+SVG 图片各 1、6 个 mermaid、8 个表格）实测导出，暴露五项缺陷，全部修复：

- **① `<center>` 题注丢失**：`<center>` 是原生 HTML、#content 直接子元素，walkBlocks 无对应分支 → 整块静默丢弃。新增 center 分支：纯文本 → 居中段落；含元素子节点 → 递归并继承居中上下文。
- **② mermaid 源码丢失**：mermaid 渲染后 `pre.mermaid-src` 内没有 `<code>` 子元素（源码是 pre 的裸文本），原选择器 `.mermaid-src code` 落空 → 图静默跳过。改为回退链 `.mermaid-src code` → `.mermaid-src` → `code`，加 textContent.trim() 守卫。
- **③ 本地图片路径失效**：阅读器把本地图片内联为 data URI（`src="data:image/...;base64,"`，原始相对路径在 `data-src`），walkInline 取到相对路径 → Rust 侧读不到文件。改为 data URI 优先（`/^data:image\//`），否则回退 data-src。
- **④ SVG 无法嵌入**：docx-rs 仅支持 PNG/JPEG。load_pic 改为 `Result<Pic, String>` 语义：data URI 分支（SVG → 明确报错文案、非 image/* → 报错、base64 解码失败 → 报错）；文件分支（file:/// 剥离、路径分隔符转换、读取失败 → 报错并截断路径）；add_runs 对 Err 输出灰色占位文本（如"SVG 图片暂不支持嵌入 DOCX（如需图片请导出 PDF）"），导出不中断。尺寸 `filter(|x| *x > 0)` 否则 400/300 兜底；`<h3 align>` 居中映射 AlignmentType::Center。
- **⑤ 导出静默挂死（用户反馈"点击没生效"真因）**：markdown.js 以 `loading="lazy"` 渲染图片，视口外图片的 `await img.decode()` 在 Chromium 中永不决（等待 intersection）→ 导出在桥接调用前无限等待，无对话框无报错。修复：decode 前置 `im.loading = "eager"`，并以 `Promise.race([Promise.all(decode), 1.5s 超时])` 兜底，导出最迟 1.5 秒内继续。
- 自检 uiDocxFixes：cx.md（center 题注 / h3 align / mermaid / data URI 图片四断言）。懒加载 decode 竞速修复为异步行为，自检脚手架无法可靠覆盖，由实机 CDP 验证替代（曾尝试早段布防+final 推迟判定的异步用例，因窗口遮挡下定时器节流行为不可靠而移除）。
- 实机验证：交底书 buildDocxModel 145 块（修复前 130 块、无 code 无 center；修复后 h24/table8/li67/p40/code6、centers:11、dataImgs:2）；派发 file.exportDocx 后保存对话框 2.3 秒内弹出（修复前永久挂死）；导出 336883B，python zipfile 校验——8 个 `<w:tbl>`、11 处 w:jc center、mermaid 源码（flowchart）在文档中、1 张 PNG 内嵌 word/media、SVG 降级占位文本、"表1/图1"题注齐全，全部 PASS。
- 版本 1.7.1 → 1.7.2（修订位：缺陷修复）。

## 27. DOCX 导出 mermaid 图转 PNG 嵌入（v1.8.0，用户需求）

此前 mermaid 图以源码块导出（docx-rs 无法嵌 SVG）。本版把渲染好的流程图栅格化成 PNG 嵌入 DOCX：

- **前端（markdown.js）**：mermaid.initialize 增加 `flowchart/class/state: { htmlLabels: false }`——节点文字改用 SVG `<text>` 而非 `foreignObject`（resvg 无法栅格化 foreignObject 中的 HTML，会丢文字）。副作用：屏幕渲染同为经典 SVG 文本模式，外观差异很小。
- **前端（app.js walkBlocks）**：mermaid 分支捕获渲染完成的 `.mermaid-svg svg`，克隆后去掉 style（max-width 干扰）、按 viewBox 推导显式 width/height，模型块改为 `{t:"mermaid", text, svg, w, h}`；无渲染结果时仍回退 `{t:"code"}`。
- **Rust（docx_export.rs）**：新增 `svg_to_png`（resvg 0.50 + fontdb 加载系统字体；小图 2x 放大、大图钳到 1200px 宽）；mermaid 分支栅格化成 PNG 居中嵌入（显示尺寸沿用 fit_dims 600px 上限），失败回退等宽源码块并在占位文本中带出原因。新增依赖 resvg（传递引入 fontdb/tiny-skia）。
- **导出时序健壮性**：doExportDocx 在构建模型前等待 mermaid 异步渲染完成（轮询 `.mermaid-block[data-done]` 中既无 SVG 也未显示回退源的块，上限 3s）——后台标签定时器被节流时，不等待会拿到没有 SVG 的模型、图全部回退源码（实机曾复现一次）。
- **测试**：cargo test 16 个（新增 svg_to_png 形状+文字栅格化、垃圾输入拒绝、真实 SVG 文件栅格化（MMD_SVG 环境变量门控）、真实模型全链路导出（MMD_MODEL 门控））；自检 uiDocxFixes 的 mermaid 断言升级为 t:"mermaid" + svg 字段 + 正尺寸。
- **验证**：以应用实际导出的 1MB 模型（桥接层临时 dump 取证，已移除）离线跑 export_docx——424KB、word/media 7 张 PNG（6 张 mermaid + 1 张文档原图）、零回退文本、零源码块；6 张真实 mermaid SVG 逐一栅格化全部成功；IPC 传输完整（1,014,984 字符、6 个 svg 字段、无 foreignObject）。保存对话框自动化在本机（亿赛通 DLP 干扰窗口标题与按键）无法稳定驱动，该环节代码与 v1.7.2（用户已实测通过）完全一致，未改动。
- 版本 1.7.2 → 1.8.0（次版本位：导出能力增强）。

## 28. 导出 DOCX 的 mermaid 图全黑修复（v1.8.1，用户反馈）

用户实测 v1.8.0：导出的流程图节点/菱形全部黑块、文字不可见（边上的"是/否"标签正常）。

- **根因**：本应用的 mermaid 图由内置 mermaid-mini 渲染（vendor 完整版 mermaid 未捆绑，属既定设计），SVG 内部**没有 `<style>`**，节点填充/描边/文字颜色全部由页面 CSS 按类注入（`.me-node { fill: var(--bg-code); stroke: var(--border-strong) }` 等）。两条栅格化路径都拿不到页面样式——resvg 不解析页面 CSS；canvas 经 `img` 加载独立 SVG 时页面样式同样失效——形状落到 SVG 默认填充色（黑）。
- **修复（app.js）**：新增 `inlineSvgStyles`——序列化前把每个 SVG 元素的 16 项计算样式（fill/stroke/stroke-width/stroke-dasharray/opacity/字体族与字号/字重/text-anchor/marker 等，getComputedStyle 已把 CSS 变量解析为实际值）内联为 style 属性，使 SVG 自包含。canvas 路径（rasterizeMermaidSvg）与 resvg 回退路径（buildDocxModel 的 svg 序列化）共用。
- **底色自适应**：canvas 底色取 `.mermaid-svg` 容器向上第一个非透明背景（无则 body 背景）——暗色主题导出深底图、浅色主题白底，不再固定白底配浅色文字。
- **显示尺寸**：fit_dims 新增高度钳制 900px（A4 可排高度）——此前 422x1776 的竖向流程图按原尺寸嵌入会超页高。
- **验证**：实机 6 张图 canvas 栅格化后像素分析——黑像素占比 0.6%~1.7%（修复前约 60%）、白底 87%~96%，与屏幕渲染一致（浅灰节点+深色文字的既定外观）；buildDocxModel(pngMap) 6/6 块携带 data:image/png（合计 1.9MB）；cargo test 16/16；自检 ×3 全绿（uiDocxFixes 新增 pngMap→img 字段断言）。
- 版本 1.8.0 → 1.8.1（修订位：缺陷修复）。

## 29. 内置 KaTeX 0.19.1 替换 miniTeX 兜底（v1.9.0，用户反馈公式渲染问题）

用户截图反馈：`\mathsf` 与 `\tag{Eq. 3}` 显示为字面命令文本，分式内数字间距异常（`0 . 6 2 2`）。

- **根因**：应用此前只有自研 miniTeX 兜底渲染器（约 120 个符号子集），不支持 `\mathsf`、`\tag` 等命令，数字/间距排版也粗糙。KaTeX 集成通道早已预留（index.html 引用 vendor/katex/、renderMath 优先 KaTeX、MIME 支持 woff2），但库文件因外网封锁一直缺失。
- **升级**：引入 KaTeX 0.19.1 完整发行包（katex.min.js 273KB + katex.min.css + 20 个 woff2 字体，合计 557KB）置于 web/vendor/katex/；renderMath 以 `output:"html"` 调用（避免 MathML 重复文本影响检索与 DOCX 文本提取），加载失败仍自动回退 miniTeX。
- **构建改造**：build.rs 扩展为递归扫描 web/ 自动生成 EMBEDDED_ASSETS（include_bytes 表），main.rs 改为 `include!(concat!(env!("OUT_DIR"), "/assets.rs"))`——新增静态资源不再需要手工登记；CSS 中 woff2 优先于 woff/ttf，仅打包 woff2（Chromium 不会请求其余格式）。
- **自检**：新增 katexLoaded / katexRender / katexUsed 三项（库已加载、`\mathsf`+`\tag` 渲染无字面残留、MDRender.parse 实际走 KaTeX）；顺带修复 uiPreviewFollow/uiPreviewReverseSync 对高视口的脆弱性——填充段落数改为按 reader.clientHeight 自适应（最大化 2560×1440 下原 12 段内容整屏放得下、无滚动可测，曾致两项误报失败）。
- **验证**：等价公式文档（截图两条公式 + 积分 + 矩阵）4 个块级 + 2 个行内公式全部 KaTeX 渲染，`\mathsf`/`\tag` 无字面残留；截图确认分式、编号右对齐、矩阵、积分均正确；cargo test 16/16；自检 ×3 全绿。
- **已知限制**：DOCX 导出仍不含块级公式（walkBlocks 无 math 分支，miniTeX 时代即如此，非本版回归）——行内公式以文本保留；如需公式进 Word 需另行实现（MathML→OMML 或图片化）。
- 版本 1.8.1 → 1.9.0（次版本位：渲染引擎升级）。

## 30. 重复 \tag 致公式红色错误文本修复（v1.9.1，用户反馈）

用户截图：`\gamma = \rho g \dots \tag {15}\tag{15}` 与 `n = \frac{N_A P}{R^{\prime} T} \dots \tag {17}\tag{17}` 整条公式显示为红色字面文本（同文档其他公式正常）。

- **根因**：PDF/Word 转换产物里同一公式出现重复 `\tag`（`\tag {15}\tag{15}`，两处空格还不一致）。KaTeX 对多个 `\tag` 是硬解析错误（"Multiple \tag"）；此前以 `throwOnError:false` 调用，KaTeX 把整条公式渲染成红色错误文本（`.katex-error`）。
- **修复（markdown.js renderMath）**：改为 `throwOnError:true` 主动捕获；失败时先 `sanitizeTeX` 清洗再重试一次——块级公式只保留第一个 `\tag`（支持 `\tag*` 与一层嵌套花括号参数），行内公式直接移除 `\tag`（KaTeX 不允许行内 tag）；仍失败才回退 miniTeX（不再出现红色错误文本）。
- **自检**：新增 katexDedupTag（`\tag{15}\tag{15}` 解析结果无 `.katex-error` 且正常渲染）。
- **验证**：等价公式文档 6 个块级公式全部 KaTeX 渲染、零 katex-error，重复 tag 公式各保留 1 个编号（15/17 右对齐）；截图确认；自检 ×3 全绿。
- 版本 1.9.0 → 1.9.1（修订位：缺陷修复）。

## 31. 原始 HTML 表格/块内行内公式不渲染修复（v1.9.2，用户反馈）

用户截图：MinerU/docvortex 转换产物的 HTML 表格（含 rowspan 的常数表）单元格里 `$g_{n}$`、`$m \cdot s^{-1}$` 等原样显示；`<div class="docvortex-algorithm">` 块内的 `$M$ 46 to ...` 同样不渲染。

- **根因**：Markdown 段落/管道表格走 renderInline（含行内公式处理），但原始 HTML 块（行首 `<tag` 起、空行止）只经 sanitizeHtml 直通，文本节点里的 `$...$` 无人处理。
- **修复（markdown.js）**：行内公式正则提为共享常量 INLINE_MATH_RE（renderInline 与新增 renderMathInDom 共用，含货币串守卫与纯数字豁免）；sanitizeHtml 清洗完成后对 DOM 文本节点补渲染——跳过 code/pre/script/style/textarea，逐文本节点按正则切分，公式片段替换为渲染后的 `.math-inline` 节点，其余文本保持原样。
- **自检**：新增 katexHtmlBlock（`<table><td>$g_{n}$</td>...` 解析结果含 katex 且无字面 `$g_{n}$`）。
- **验证**：等价 HTML 表格（18 单元格，13 个含公式）+ docvortex-algorithm div（7 处行内公式）实测——全部渲染、零字面 `$...$` 残留；截图确认；自检 ×3 全绿。
- 版本 1.9.1 → 1.9.2（修订位：缺陷修复）。

## 32. 超大文档分段滑动窗口渲染（v1.10.0，用户要求：大 md 不卡死）

用户反馈超大 md（数 MB～数十 MB）打开/滚动卡死、内存暴涨。实测 3.4MB 文档全量渲染 WebView2 +670MB（20MB 文档需 4GB+ 必崩），编辑模式进入卡死 >600s。

- **段索引（markdown.js buildSegments）**：按行扫描，在「空行且不在 ``` 围栏 / $$ 数学块内」切段；目标 128KB 或 1500 行（先到为准），无安全切点允许放大到 1MB；同时收集标题索引（TOC 用）与链接引用定义（各段解析共用）。
- **段解析（parse opts）**：`opts.refs` 传入全局引用定义（段内定义仍剥离）；`opts.lineOffset` 把段内行号映射回全文行号（data-src-line 全局一致，TOC/查找/修订锚点跨段可用）。
- **滑动窗口（app.js）**：段容器常驻（未加载段为等高占位），只保留视口上下各 2 屏的段内容；滚动停稳 120ms 后更新窗口（快速滚动期间只显示占位，不追着加载）；段在视口上方时按实测高度补偿 scrollTop，避免内容跳动；段 HTML LRU 24 段；字号缩放时未加载段占位高度按比例校准。
- **LaTeX 不降级**：段在视口外即预加载，公式由 IntersectionObserver（rootMargin 2000px）在进入可见区前渲染完成；打印/导出/查找前全量展开（hold 标志禁止展开期间卸载），完成后恢复窗口。
- **功能适配**：TOC 由段索引标题构建（data-line 跳转）；查找改为源文本计数（与替换口径一致）+ 命中行加载对应段 + 段内 DOM 标记；打印/导出先 loadAllSegments 全量展开（大文档数秒，toast 进度）；编辑模式退出时清空 textarea（隐藏 2.7MB textarea 实测 ~9s，内容已在 tab.doc 中，重进恢复）。
- **实测（3.43MB / 1 万节）**：打开 232ms（原 1376ms）；DOM 节点 ~2600（原数十万）；全文档滚动扫一遍内存仅 +20MB；段高估算误差 <1%（实测 48190 vs 估算 48504）；TOC 跳转 ~30ms；查找 1 万命中即时计数；编辑模式退出 10.8s → 0.49s（进入 ~2.3s，textarea 赋值固有）。
- **自检**：segIndex（围栏内空行不切段/段行号连续覆盖全文/标题收集）、segParse（全局 refs + 行号偏移）、uiSeg*（分段渲染/窗口有界/跳转/查找）。
- 版本 1.9.2 → 1.10.0（次版本：新功能）。

## 33. 图片原图嵌入文档（v1.11.0，用户要求：像 Word 一样图片随文档保存）

用户要求把图片原图直接嵌入 `.md`（而非引用外部附件）。先出分析方案（路径 2：文末媒体块）确认后实施。

- **文档格式**：文末单行 HTML 注释 `<!-- mdr-media: {"version":1,"items":[{"id","mime","data"}]} -->` 集中存放 base64 原图；正文只写短引用 `![alt](mdr-media://<内容哈希>)`。注释形式对旧版/第三方不可见（不会把巨量 base64 当代码块渲染）；mdr-rev 块保持在最后（rev 正则锚定文末）。
- **载入/保存（app.js normalizeDoc/serializeDoc）**：载入剥离媒体块进 `doc._media`（与 mdr-rev 同模式，循环剥离两种块兼容任意顺序）；保存时正文与媒体块之间留一空行（往返幂等）；旧附件式文档零改动（无块则 `_media=null`，路径引用照旧）。
- **渲染（markdown.js setAssetResolver + app.js boot）**：解析期把 `mdr-media://id` 同步解析为内存映射的 data URL（无需桥接异步读盘）；`resolveImages` 跳过 `mdr-media:`。
- **插入（app.js insertImageData/taImage/paste）**：选图或 Ctrl+V 粘贴截图 → 读字节 → FNV-1a 64 位内容哈希 id（同图去重）→ 入 `_media` → 插入短引用；>25MB/非图片拒绝。
- **命令（编辑菜单）**：嵌入图片…（扫描本地路径引用 → 确认 → 批量改写为嵌入）、提取图片…（媒体写回文档目录并改回路径引用，重名自动加后缀）。
- **桥接（Rust）**：fsops `read_image_abs`（任意绝对路径→data URL，仅图片、≤25MB）、`write_asset`（data URL→落盘，返回文件名）；bridge dispatch + pywebview-shim 方法表。
- **兼容**：旧版打开带媒体块的文档——块不可见、图片裂图但数据不丢（纯文本，旧版保存不删）；新版打开旧文档零迁移。
- **实测（CDP）**：路径引用 → 嵌入（内容变 mdr-media://、预览 data URL、保存文件含块）→ 移走原图重载仍显示（自包含）→ 提取（290 字节原样写回、引用改回路径）→ 粘贴 data URL 直接嵌入；自检 ×3 全绿（新增 mediaNormalize/mediaRoundTrip/mediaRevOrder/mediaRevBoth/mediaResolve/mediaOldCompat），cargo test 18/18（新增 read_image_abs_data_url/write_asset_round_trip）。
- 版本 1.10.0 → 1.11.0（次版本：新功能）。

## 34. 移动 md 文件后图片丢失自动修复（v1.11.1，用户反馈：移动文件后图片显示不出来）

用户把附件引用式文档移到别的文件夹后图片裂图（嵌入媒体块文档不受影响，实测移动后正常）。

- **自动修复（app.js repairMissingImages）**：打开文档后扫描相对图片引用，缺失时按文件名在「当前目录树（深 3）」与「最近记录中同名文档的旧目录（移动前位置）」查找；唯一命中即复制到文档所在文件夹（桥接 read_image_abs + write_asset）并改写为相对路径，toast 报告；同名多处不猜，提示手动修复。每文档只尝试一次。
- **手动修复（编辑 → 修复图片路径…）**：无最近记录时，选图片现所在文件夹（深 6 递归）按文件名找回，同样复制 + 改写。
- **桥接（Rust）**：fsops `file_exists`（存在性检查，不读内容）、`find_files`（文件名大小写不敏感递归查找，深度 ≤6，跳过隐藏目录，2 万条目预算）；顺带修正 write_asset 的 SVG 扩展名（svg+xml → svg）。
- **实测（CDP）**：A 目录打开（写入最近记录）→ 仅移动 doc.md 到 B → 打开 B 自动找回并复制 pic.png（290B 原样）→ 图片正常；全新配置（无最近记录）→ 打开裂图并提示 → 手动修复选 A 目录 → 复制 + 改路径成功。
- **自检**：mediaRelRefs；cargo test 19/19（新增 file_exists_and_find_files、SVG 扩展名断言）。
- 版本 1.11.0 → 1.11.1（修订位：缺陷修复）。

## 35. 追踪编辑支持粘贴图片（v1.11.2，用户反馈：追踪编辑模式 Ctrl+V 粘贴图片未实现）

粘贴处理原先只绑定在编辑窗格 `#editor`，追踪编辑的 `#trackText` 没有绑定。

- **共享绑定（app.js bindImagePaste）**：粘贴处理抽为 `bindImagePaste(ta)`，`bindEditor`（#editor）与 `bindTracking`（#trackText）共用；剪贴板图片 → FileReader → data URL → `insertImageData` 嵌入并插入 `mdr-media://` 短引用。
- **会话标签定位**：`insertImageData` 的媒体映射写入改为优先 `state.trackSession.tabId` 对应标签（追踪会话期间切标签也不会写错文档）。
- **自检**：runSelfTest 改为 async（粘贴走 FileReader 异步）；新增 uiTrackPasteImage——模拟 DataTransfer 图片粘贴到 trackText，断言值含 mdr-media:// 且媒体映射非空。
- **实测（CDP）**：真实 PNG 粘贴进追踪会话 → 短引用 + 媒体入映射（同图命中内容哈希去重）→ 提交后预览 naturalWidth 64 正常渲染。
- 版本 1.11.1 → 1.11.2（修订位：缺陷修复）。

## 36. 预览模式粘贴图片无反馈修复（v1.11.3，用户反馈：新增图片后文件大小未变）

全链路实测：编辑粘贴 / 追踪粘贴 / 工具栏选图 / 内容去重 / 保存 / 移文件重开 均正常（32B 文档贴 438KB 图 → 584KB；重复图仅增引用文本 39B）。发现真实缺口：**预览（阅读）模式下 Ctrl+V 无任何反应**——粘贴处理只存在于编辑/追踪窗格，用户会误以为图片已加入。

- **预览粘贴（app.js bindPreviewPaste）**：文档级 paste 处理（跳过 textarea/input/contenteditable 与编辑/追踪模式），剪贴板图片 → 嵌入媒体 → 追加 `![图片](mdr-media://id)` 到文末 → toast「已嵌入图片并追加到文末（约 N KB），按 Ctrl+S 保存」。
- **自检**：新增 uiPreviewPasteImage（模拟 DataTransfer 图片粘贴到 document.body，断言文末出现短引用且媒体映射非空）。
- **实测（CDP）**：预览模式粘贴 280KB 图 → 文末短引用 + 预览渲染（naturalWidth 640）→ 保存后文件 26B → 374KB。
- 版本 1.11.2 → 1.11.3（修订位：缺陷修复）。

## 37. 同进程重开文档丢失嵌入图片/修订（v1.11.4，用户反馈：保存后不退出程序重开 md 图片不显示）

用户实测：编辑模式粘贴图片、保存后不退出程序重新打开同一 md，图片裂图；退出程序再开正常（文件本身正确）。

- **根因**：openInTab 先 `normalizeDoc(doc)`（剥离媒体/修订块进 doc._media/_rev），命中已打开标签时又 `activateTab(existing.id, doc)`，其中再次 `normalizeDoc(newDoc)`——块已被剥离，第二次调用开头把 _media/_rev 重置为 null → 内存映射清空，`mdr-media://` 无法解析。修订块（mdr-rev）同样受影响（同进程重开丢修订/批注）。
- **修复**：① activateTab 不再重复 normalize（openInTab 已处理）；② normalizeDoc 幂等——内容中已无对应块时保留上次解析结果（prevRev/prevMedia 回填）。
- **自检**：新增 mediaIdempotent（同一对象连续 normalize 两次媒体不丢）。
- **实测（CDP）**：编辑粘贴 → 保存 → 同进程 openFile 重开：_media 保留、图片 naturalWidth>0；修订文档同进程重开 revisions 保留（before=1/after=1）。
- 版本 1.11.3 → 1.11.4（修订位：缺陷修复）。

## 38. 侧栏改为「目录 / 文件 / 最近」+ 标签拖出独立窗口（v1.12.0，用户需求）

- **侧栏页签**由「文件 大纲 最近」改为「目录 文件 最近」：目录（文档标题）提到第一位并**默认显示**；菜单 / 工具栏 / 快捷键提示中「文档大纲」更名「文档目录」。**打开文件夹时自动切到「文件」页**并展开侧栏（修复：此前停在当前页签，文件列表不可见）。
- **标签拖出成独立窗口（Chrome 式）**：把标签拖到标签栏外放开 → 以 `--new-window <path>` 启动新进程窗口，只装该标签；原窗口关闭该标签。
  - Rust：`Api::new` 增加 `new_window` 标志；新 RPC `is_new_window`（查询本进程是否拖出实例）与 `open_new_window(path)`（DETACHED_PROCESS 拉起子进程）；`--new-window` 实例**跳过单实例裁决**（不转发不监听）。shim METHODS 同步。
  - JS：boot 查询 `is_new_window`，拖出实例跳过 `restoreSession`；`saveSession` 在 newWindowMode 下**不写共享配置**（防止覆盖主窗口会话——两窗口共用 exe 旁同一 config）。`tearOffTab` 拒绝：无路径（未保存新建）/ 有未保存修改 / 仅剩一个标签，toast 提示。
  - 拖出判定**双路径**：① 原生 DnD——dragend 时页内未收到 drop（新增 `dropReceived` 标志；修复此前用 dropTargetId 误判：拖拽途中掠过其他标签会置位且离开页面后无 dragover 清除）且指针在视口外（`dragleave` relatedTarget=null 或坐标越界；Chromium 窗口外放开可能报真实越界坐标也可能报 0,0，两者都判）；② 指针兜底——pointerdown 时 `setPointerCapture`，若原生 DnD 未启动（WebView2 偶发不触发 dragstart），窗口外 pointerup 同样触发拖出；原生 DnD 启动时 pointercancel 自动让位，不会重复触发。
  - 实测（真实鼠标 E2E ×4，前台切换后）：拖出后 2 进程、新窗口仅含拖出标签且不恢复会话、主窗口移除该标签、共享配置会话未被新窗口覆盖；页内拖拽排序回归正常。
  - 已知限制：SendInput 合成输入下 WebView2 不投递内部拖拽的 dragover/drop（dragstart/dragend 正常）——平台怪癖，真实鼠标不受影响（v1.4.0 重排序以来无用户反馈问题）；拖出窗口自身的标签集不持久化（单一共享配置文件，Chrome 式每窗口会话需配置分文件，暂不做）。
- 自检新增：uiSidebarTabOrder、uiSidebarDefaultToc、uiTearOffRefuseNoPath、uiTearOffRefuseDirty；cargo 新增 new_window_rpc_contract（共 20 项）。
- 版本 1.11.4 → 1.12.0（次版本：新功能）。

## 39. 拖出标签栏即可触发独立窗口（v1.12.1，用户反馈：必须拖到桌面/任务栏才生效）

用户实测：v1.12.0 拖出标签后必须拖到窗口外（桌面/任务栏）松手才生成独立窗口；拖出标签栏但仍在窗口内（正文区等）松手无效。

- **修复**：拖出判定改为 Chrome 式"释放点在标签栏外即触发"——新增 `pointOutsideTabbar(x, y, margin)` 谓词（#tabbar 矩形外扩 10px 容差，防止贴栏误操作），dragend 与指针兜底 pointerup 均采用；窗口外释放的原有判定（dragOutside / 坐标越界 / 0,0）保留为超集。
- **位置跟踪**：新增文档级 passive dragover 监听记录 `lastDragPos`（dragend 在窗口外可能报 0,0，用最后已知位置兜底）；dragstart 时初始化。
- **顺带修复（拖放遮罩误弹）**：`setupDropZone` 原对任何拖拽（含内部标签拖拽）显示"拖放文件"遮罩并在 window 上无条件 preventDefault/接管 drop；现以 `dataTransfer.types` 含 "Files" 为准（`isFileDrag`），标签拖拽经过正文区不再弹遮罩、window drop 不再吞内部释放事件。
- 自检新增 uiTearOffBarGeom（栏内 false / 栏下 true / 栏上 true / 窗口外 true）。
- **实测（真实鼠标 E2E ×4）**：拖到正文区松手 → 拖出 ✓；拖到工具栏方向松手 → 拖出 ✓；拖到窗口外（任务栏）→ 拖出 ✓（回归）；栏内横向拖拽 → 不拖出 ✓。
- 版本 1.12.0 → 1.12.1（修订位：缺陷修复）。

## 40. 标签 X 关闭失效 + 拖拽"禁止"光标（v1.12.2，用户反馈 ×2）

- **X 关闭失效**（v1.12.0 引入的回归）：指针捕获兜底对落在 `.tab-close` 上的 pointerdown 也执行 `setPointerCapture`，指针捕获会把后续 click 重定向到捕获元素（标签本身），X 按钮的 click 监听器收不到事件 → 点 X 关不掉。修复：pointerdown 落在关闭按钮上时跳过捕获（原生 DnD 拖出不受影响——dragstart 在标签任意位置仍可触发）。
- **拖拽"禁止"光标**：内部标签拖拽经过标签栏以外区域（正文/侧栏/工具栏）时无 dragover preventDefault，浏览器判定"不可放置"，光标显示圆圈斜杠。修复：文档级 capture dragover 在 `dragId != null` 期间全局 `preventDefault()` + `dropEffect = "move"`；配套文档级 drop 捕获阻止默认行为（拖出判定仍统一由 dragend 处理，栏外释放 → 拖出语义不变）。
- **加固**：pointerdown 时清空陈旧原生拖拽会话（dragId/dropTargetId/dragOutside/dropReceived）——dragend 偶发丢失时 dragId 残留，迟到的 dragend 可能对旧标签误触发拖出。
- 自检新增：uiTabCloseAfterPointer（pointerdown 落 X 后 click 仍能关闭）、uiDragCursorAllowed（内部拖拽期间 content 上 dragover 被 preventDefault）、uiDragCursorNoTear（容器 drop + dragend 不触发拖出）；修正上版自检 uiTabClose 断言顺序（X 回归测试插入位置导致标签数错乱）。
- **实测（真实鼠标）**：点 X → 标签关闭 ✓；拖到正文区松手 → 拖出 ✓（新进程）；自检 ×3 全绿、cargo 20/20。
- 已知：SendInput 合成输入下 WebView2 偶发不投递 dragover/pointermove（测试环境怪癖，真实鼠标不受影响；自检以合成事件覆盖判定逻辑）。
- 版本 1.12.1 → 1.12.2（修订位：缺陷修复）。

## 41. 阅读模式行号 + 主工具栏插入图片 + 版本一致性守卫（v1.13.0，用户需求 ×2）

- **背景 A**：用户称"丢失了 1.11.4 的图片嵌入功能"。实测六条链路（编辑粘贴/保存重开/预览粘贴/embedImages 菜单/格式栏按钮/拖出窗口）全部正常，git diff v1.11.4..HEAD 图片代码零改动——判定为用户侧运行了旧构建（新版本号 exe + 旧内嵌前端，表现为"新功能丢失"）。对策：版本守卫（见 C）+ 主界面插入图片按钮提升可发现性（见 B）。
- **背景 B**：用户要求主界面（阅读模式）像编辑模式一样显示行号。
- **A. 阅读模式行号**：渲染器已在顶层块注入 `data-src-line`（0 基，分段模式经 lineOffset 映射全文行号）。`decorateLineNumbers(root)` 给每个带锚点的块插入 `<span class="mdr-ln">N</span>`（N = data-src-line + 1，绝对定位 left:-46px，块加 `.mdr-ln-host{position:relative}` 随块高度自动对齐；`:scope > .mdr-ln` 判重保证幂等）；`stripLineNumbers` 反向清理；`applyLineNumbers` 按 `cfg.lineNumbers` 切换 `#content.linenum`（padding-left:58px）；`toggleLineNumbers` 切换 + 持久化 + toast。挂钩点：renderDocIntoPage 渲染后、loadSegment 分段加载后（幂等装饰）。打印/PDF 隐藏（.mdr-ln{display:none} + padding 归零）。命令 `view.lineNumbers`（视图菜单"显示行号"，默认关）。注意：图片与文字同段落时共用段落行号（Markdown 行为，非缺陷）。
- **B. 主工具栏插入图片**：btnInsertImage（btnMarkup 后，图片图标）+ 编辑菜单"插入图片…"（edit.insertImage）。`insertImageMain()`：编辑/追踪模式委托 taImage(trackText/editor) 光标插入；阅读模式 `appendImageToDoc(dataUrl)` 嵌入追加文末（与 bindPreviewPaste 共用，v1.11.3 重构出的函数）。
- **C. 版本一致性守卫**：`web/version.txt`（内容 = 版本号，build.rs 自动内嵌）；main.rs 启动（非 selftest、单实例裁决之后）比对 `embedded_asset("version.txt")` 与 APP_VERSION，不一致或缺失 → rfd Warning 弹窗（不退出）。cargo test `asset_version_consistent` 强制 version.txt 与 Cargo.toml 同步（防升版漏改）。
- **自检新增**：uiLineNumOn（开：.mdr-ln 数量 = data-src-line 块数、首标签 = 首块行号+1、content 有 linenum 类）、uiLineNumOff（关：清零 + 类移除）、uiInsertImageMain（mock pick_image → 阅读模式点击 btnInsertImage → 内容含 mdr-media:// 引用 + img naturalWidth>0）。
- **实测（CDP）**：行号开（.mdr-ln 标签 1、3 正确、位于块左侧、cfg 持久化）→ 关（清零、类移除、cfg=false）；主工具栏插入图片（mock pick_image → 内容增长、含 mdr-media://、img naturalWidth>0、媒体去重 1 条）；自检 ×3 全绿、cargo 21/21（含 asset_version_consistent）。
- 版本 1.12.2 → 1.13.0（次版本位：新功能）。

## 42. stateDiagram-v2 状态图显示为纯代码修复（v1.13.1，用户反馈）

- **现象**：用户文档里的 `stateDiagram-v2` 状态图渲染为纯源码（截图：MERMAID 卡片内显示 `stateDiagram-v2` 原文）。
- **根因**：内置 `mermaid-mini.js` 只支持 `flowchart` / `graph`（`supported()` 仅匹配这两个关键字），状态图落入 `showMermaidFallback` → `MermaidMini.render` 返回 null → 显示 `.mermaid-src` 源码。vendor 完整版 mermaid 未捆绑（离线环境也无法下载），属既定设计。
- **修复（mermaid-mini.js 新增状态图引擎）**：
  - `parseState`：`stateDiagram` / `stateDiagram-v2` 解析——转换 `A --> B : label`（分隔符兼容半角 `:` 与全角 `：`）、`[*]` 起止伪状态（每作用域独立）、复合状态 `state X { ... }`（递归）、`state "desc" as id`、`state id : desc`、`state id <<choice|fork|join>>`、note（单行/多行 `end note`，虚线无箭头连接）、`direction LR|RL|TD|BT`、`%%` 注释；`classDef/class/style/click` 忽略。
  - `stateDepthMap`：DFS 回边剔除 + 最长路径分层（状态机循环常见，回边画成向上箭头，保证自上而下可读）。
  - `layout()` 扩展：`n.fixed` 固定尺寸节点（伪状态 16×16、bar 56×8、choice 28×28、note、复合状态框）；`g.depthMap` 预设分层（流程图路径不变）。
  - 复合状态：先递归布局内部作用域，外框尺寸 = 内部内容（含标签）边界 + 标题栏 26px + 内边距 16px；外框内绘制标题（`.me-sgtitle`）与内部图（偏移渲染）。
  - 标签避让 `placeEdgeLabels`：沿边取候选点（t=0.5/0.42/0.58/…）+ 垂直偏移（两侧，opposite 边自然分列两侧）+ 额外偏移（0/16/36/60），按与节点/已放标签的重叠面积打分取最优；长标签 `wrapLabel` 按 200px 贪心换行（CJK 按字、拉丁优先空格）。
  - `graphBounds`：边界包含节点、复合框内部内容与标签矩形，SVG viewBox 随内容扩展（可负坐标）。
  - CSS 新增：`.me-pseudo` / `.me-pseudo-ring`（起止圆点）、`.me-note` / `.me-note-text`、`.me-comp`（复合状态框）。DOCX 导出经 `inlineSvgStyles` 计算样式内联自动兼容。
- **自检新增**：uiMermaidState（状态图渲染出 SVG、含 .me-comp/.me-pseudo/.me-pseudo-ring、源码隐藏）、uiMermaidStateNodes（节点 ≥4、边 ≥6）。
- **实测（CDP + 截图）**：用户截图原图（19 行状态机：11 状态、1 复合状态、18 边、16 标签）渲染为完整状态图，标签无节点重叠（仅复合框内标签按设计位于框内）；扩展语法（direction LR、`state "空闲状态" as Idle`、note、choice、`[*]` 终止、全角冒号）全部渲染；flowchart 回归正常；自检 ×3 全绿、cargo 21/21。
- 限制：时序图 / 类图 / 甘特图 / 饼图 / ER 图等仍回落源码（完整 mermaid.js 可放 `web/vendor/mermaid/mermaid.min.js` 自动启用，当前环境无网络未捆绑）。
- 版本 1.13.0 → 1.13.1（修订位：缺陷修复）。

## 43. Mermaid 渲染升级：曲线连线 + 减少交叉 + Mermaid 默认风格（v1.14.0，用户反馈）

- **现象**：用户反馈"现在的 mermaid 显示很多线都是只有直线，互相交叉了，能做成这种类型的 mermaid 显示吗？"并附 Mermaid 默认风格参考图（浅紫圆角节点、曲线边、带底色的标签、回边绕侧）。
- **根因**：v1.13.1 的连线是节点中心到中心的直线段（`clipPoint` + `L` 命令），层内节点按声明顺序排列，回边与跨层边直接穿过节点/复合框。
- **改动（mermaid-mini.js）**：
  - **层内排序**：`layout()` 增加 barycenter 扫描（6 轮上下交替，按相邻层邻居平均位置排序，稳定排序），减少边交叉；节点记录 `n.layer`。
  - **曲线路由 `routeEdges`**：前向边从源节点主轴向面出、入目标对面（三次贝塞尔 S 曲线，控制点在主轴向中点）；同层边连接侧面；多前向边在节点面上按对端 cross 坐标排序分散锚点（避免出/入边交叉）。
  - **跨层避障**：前向边跨层且 S 曲线穿过其他节点时，`corridorWaypoints` 在各中间层的空隙（节点间隙 ≥28px 或两侧外扩 36px）选离直线最近的通道，生成「源 → 通道上/下沿 → 目标」的链式 S 曲线（`segs` 多段表示）。
  - **回边绕侧**：`detourSide` 选择未被同层节点遮挡的侧（右/左，水平方向为下/上），圆角正交路由（出侧 → 沿 `maxRight+arc`/`minLeft-arc` 竖直 → 入侧），按跨度从大到小嵌套（宽弧在外）；同侧锚点沿边分散。
  - **标签与边界**：`routeSamples`/`routeAt` 按弧长采样，`placeEdgeLabels` 沿曲线取点 + 切线法向偏移；标签改带底色矩形 `.me-elabel-bg`；`graphBounds` 纳入路由采样点、子图框与标签矩形；flowchart 与状态图统一 viewBox 自适应（可负坐标）；`ST_LABEL_MAX` 200 → 320（避免长标签孤字换行）；状态节点圆角 12 → 8。
  - **CSS（style.css）**：Mermaid 默认主题配色——浅色 `.me-node` `#ececff`/`#9370db`、文字/边 `#333`、标签底色 `#f0f0f0`、复合框 `#f7f7ff`、子图 `#ffffde`/`#aaaa33`、note `#fff5ad`；深色主题对应暗紫变体（`html[data-theme="dark"]`）。DOCX 导出经 `inlineSvgStyles` 自动兼容。
- **自检新增**：uiMermaidCurves（状态图所有 `.me-edge` 路径含 `C` 曲线命令且 `.me-elabel-bg` ≥5）。
- **实测（CDP + 截图）**：用户原图状态机（11 状态/1 复合/18 边/16 标签）浅色与深色主题下曲线、回边绕左/右侧、跨层走间隙、标签无遮挡；扩展语法（direction LR、note、choice）与 flowchart 回归正常；自检 ×3 全绿（219 项）、cargo 21/21。
- 版本 1.13.1 → 1.14.0（功能位：渲染升级）。

## 44. Mermaid 布局重做：跨层通道 + 锚点分散 + 侧面扇出（v1.15.0，用户反馈）

- **现象**：用户反馈"很多线都连到一起了，mermaid 图中每个框上下左右的布局也可以优化一下分布规则，让整张图显得协调好看"，附复杂状态机截图（S1~S8 + 复合状态 S4，大量跨层前向边与回边，两条 note）。
- **根因**：v1.14.0 的跨层边走中间层空隙的 corridor 通道，多个跨层边挤在同一空隙且回边绕侧，线与线重叠成束；节点面锚点只按对端 cross 排序、不按数量扩展；note 不分左右；标签只避节点不避其他连线。
- **改动（mermaid-mini.js）**：
  - **虚拟节点通道 `layout()`**：每条跨层边（La≠Lb）在中间层插入 dummy 节点 `__d<边>_<层>`（w=0,h=0，`dummy:true`），加入 `nodes` 与 `layers`，`g.chains = Map(edge → {items, back})`；chain 邻接 preds/succs 参与 barycenter（12 轮上下交替，保留最优快照）；定位时真实节点居中于 `maxCross/2`，dummy 与 note 按序在两侧以 GAP_CROSS=36 排布；`noteRank`（note left=0 / 普通=1 / note right=2）稳定排序；输出 `g.layerMain = {lo, hi}` 记录各层主坐标范围。
  - **路由 `routeEdges`**：删除 corridor/detour/hitsNode 等旧逻辑。chain 的 `mids` 为每个 dummy 的 [enter, leave] 两点（`flowPos/flowNeg` 按方向取层主坐标上下沿，`toPt` 映射到 x/y），相邻点间用 `sCurve`（同 cross 退化为直线，跨间隙为对角 S 曲线，水平位移发生在层间隙内）；锚点请求按 (nodeId|side) 收集，flow 面按对端 cross 升序、side 面按对端距离降序（最远最高）排序，`usable = max(0, min(sz-14, 40*(cnt-1)))` 均布。
  - **侧面扇出**：`pickExit`——chain 前向边首跳方向强烈偏向一侧（|Δcross| > 2|Δmain| 且超出半宽+24）时从侧面出线，避免多条跳跃线堆在同一面；`sCurve(p0,p3,vert)` 按面朝向（top/bottom 为竖直切线）决定控制点方向，同层边也按出口面取切线方向。
  - **hub 加宽**：度数 >4 的非菱形节点宽度下限 `12*deg+16`，让锚点有空间分散。
  - **note 侧向**：`parseState` note 正则捕获 `left of|right of|over` → `st.noteSide`，`addNote(scope,target,text,side)`，`buildStateGraph` 复制 `n.noteSide`。
  - **标签避让**：`placeEdgeLabels` 预计算各边 `routeSamples`（index 2 起每 3 点采样），候选标签矩形内其他边采样点每个 +120 罚分；`nodeRects` 过滤 dummy。
  - **渲染**：`emitStateGraph`/`toSVG` 节点循环 `if (n.dummy) return;`。
- **实测（node dump + CDP 截图）**：用户原图状态机 TD/BT/LR/RL 四方向均 0 条边穿真实节点（仅 comp 内部坐标误报）；主列节点全部对齐 cx=386；S3 底部箭头由 9 个挤在一起变为 5 个分散锚点，4 条跳跃线从右侧面扇出；note6/note7 位于 S7/S8 右侧；state.md / extra.md / flow.md（flowchart TD + LR 状态图）回归正常；自检 216 项全绿、cargo 21/21。
- 版本 1.14.0 → 1.15.0（功能位：布局优化）。

## 45. Mermaid 渲染切换为内嵌真 mermaid v11（v1.16.0，用户反馈）

- **现象**：用户反馈内置 mermaid-mini 的图形"还是不好看"，要求像 opencode 本地 md 查看器一样显示（附 4 张参考截图：opencode 用真 mermaid.js 渲染同一份状态机与空调系统文档）。
- **方案**：不再自绘几何，改为离线内嵌真 mermaid v11——从本机 opencode Electron 安装包（`D:\Asoftwares\OpenCode\resources\app.asar`）提取其自带的 mermaid ESM 分块，用与 opencode 完全相同的 `initialize({ startOnLoad: false, securityLevel: "strict", theme })` 渲染；mermaid-mini 保留为加载失败时的回退。
- **改动**：
  - **`web/vendor/mermaid/`（新增，60 个 chunk，约 6.7MB）**：`mermaid.core-DPJNDuYW.js`（1.2MB，含 API 与 stateRenderer-v3 等）+ `dagre` / `layout` / `stateDiagram` / `flowDiagram` / `sequenceDiagram` / `classDiagram` / `erDiagram` / `ganttDiagram` / `pieDiagram` / `journeyDiagram` / `gitGraphDiagram` / `mindmap` / `timeline` / `quadrant` / `sankey` / `xychart` / `blockDiagram` / `architectureDiagram` / `c4Diagram` / `requirementDiagram` / `kanban` / `venn` / `ishikawa` / `wardley` / `cynefin` / `railroad` / `swimlanes` 等全部图表 chunk 及共享 chunk。
  - **`shim.js`**：原 chunk 从 opencode 主包 `main-D8SaEltJ.js` 静态导入两个辅助函数，改为从 shim 导入（导出名 `_` = `__vitePreload`（直接调用模块工厂，忽略预加载依赖）、`aI` = `getDefaultExportFromCjs`，保持 chunk 内导入语句与别名不变）；同时清除 39 个 chunk 内对 `main-D8SaEltJ.js` / `styles-B7XgGBpo.js` 的副作用 `import`（否则会拖入整个 opencode 应用包）。
  - **`mermaid.min.js`（加载器）**：经典脚本，按自身 URL 动态 `import()` core 并把 API 挂到 `window.mermaid`，暴露 `window.__mermaidReady`（Promise）与 `window.__mermaidFailed`；index.html 原有 `<script src="vendor/mermaid/mermaid.min.js">` 占位直接生效。
  - **`markdown.js` `enhanceMermaid`**：full mermaid 未就绪且 `__mermaidReady` 存在时等待其完成再重试（失败标记 `__mermaidFailed` 后走 mini）；`initialize` 去掉旧 `htmlLabels:false` 覆盖，与 opencode 一致用 mermaid 默认（htmlLabels 开）；渲染失败仍回退 `MermaidMini`。
  - **`app.js` 自检**：新增 `waitMermaidBlocks()` 等待异步渲染；mermaid 断言改为真 mermaid DOM——流程图 `g.node` ×2 / `path.flowchart-link` ×1；状态图 `g.node` ≥4 / `path.transition` ≥6 / `.edgeLabel` ≥5 且源码隐藏；查找用例（fm.md）渲染后先等待再检索。
- **验证**：自检 ×3 全绿（219 项）、`cargo test --release` 21/21；ac.md / state / extra / flow / 用户原文档《空调系统运行过程.md》（27 节点 53 边）全部渲染成功、无回退源码；截图 full11.png（ac.md 2400×2042）、full12.png（原文档 2400×8823）用户确认观感 OK。
- 版本 1.15.0 → 1.16.0（功能位：渲染升级）。
