# MD Reader (Rust Edition)

**A portable Markdown reader built for Windows.** Double-click to run, fully offline, and it turns `.md` files into beautifully typeset documents: tables, diagrams, math formulas and syntax-highlighted code included. It can also edit text like Word, keep tracked changes, add comments, and export to PDF / Word.

- Current version: **v1.16.0**
- Supported systems: Windows 10 / 11 (64-bit)
- 简体中文: [README.md](README.md)

## Contents

1. [What it is](#1-what-it-is)
2. [Get started in 5 steps](#2-get-started-in-5-steps)
3. [Installation](#3-installation)
4. [Opening files](#4-opening-files)
5. [Interface tour](#5-interface-tour)
6. [Reading features](#6-reading-features)
7. [Search and replace](#7-search-and-replace)
8. [Editing documents](#8-editing-documents)
9. [Images: embed, paste, extract, repair](#9-images-embed-paste-extract-repair)
10. [Export to PDF and Word](#10-export-to-pdf-and-word)
11. [Settings and data](#11-settings-and-data)
12. [Keyboard shortcuts](#12-keyboard-shortcuts)
13. [FAQ](#13-faq)
14. [For developers](#14-for-developers)

---

## 1. What it is

In one sentence: **MD Reader is a program made specifically for viewing and editing `.md` files**, just like using Word to read a document — except the files it opens are Markdown plain-text files.

> A few terms first:
> **Markdown** — a way of writing formatting with plain text. Put `#` before a line to make a heading, wrap text in `**` to make it bold.
> **.md file** — a file saved in Markdown syntax. It is plain text; Notepad can open it (but you will only see the symbols, not the formatting).
> **Rendering** — the process of turning "plain text with symbols" into a "properly typeset document". This is the core job of MD Reader.

### What it can do

| What you want | How MD Reader does it |
|---|---|
| Read `.md` files | Automatic typesetting: headings, lists, tables, quotes, code blocks, footnotes, task lists |
| View diagrams | ```` ```mermaid ```` code blocks are drawn as diagrams; zoom and pan supported |
| View math formulas | Built-in KaTeX with full LaTeX syntax, including `\tag` numbering |
| View several files at once | Browser-style tabs, drag to reorder, tear off into separate windows, restored on next launch |
| Find text | `Ctrl+F` to search with match count, `Ctrl+H` to replace |
| Read at night | One-key dark / light theme switching |
| Change a few words | Built-in edit mode (split view with live preview) or tracked edit (one paragraph at a time) |
| Review documents | Revision mode: accept / reject changes, write comments, reply, resolve |
| Put screenshots into a document | Just press `Ctrl+V`; the original image is written into the `.md` file and never gets lost |
| Send to others | Export PDF (A4, no headers/footers) or Word (.docx) |
| Open very large documents | A 3 MB document opens in about 0.2 s with bounded memory use |

### Highlights

- **Portable**: no installer needed; copy it anywhere and run. Deleting the folder is the uninstall.
- **Fully offline**: no network access, no uploads; files are processed locally only.
- **Single instance**: launching the exe again does not open a second window; new files open as new tabs in the existing window.
- **Large files stay fast**: documents over 300 KB are rendered in segments, loaded on demand as you scroll.
- **Images never lost**: the original image can be written directly into the `.md` file (like Word), so sending the file, switching computers or moving folders keeps images intact.
- **Automatic encoding detection**: UTF-8, GBK (GB18030), UTF-16 and other common encodings are detected automatically, so Chinese text does not turn into garbage.

---

## 2. Get started in 5 steps

Do not want to read the long manual? These 5 steps are enough to start reading:

1. Copy the whole **MD Reader folder** to your computer (for example `D:\Tools\MD Reader\`).
2. Double-click **mdreader.exe** in that folder.
3. If the blue "Windows protected your PC" window appears, click **More info**, then **Run anyway**.
4. **Drag a `.md` file into the window** (or press `Ctrl+O` to pick one).
5. Start reading. Press `Ctrl+D` for dark mode; hold `Ctrl` and scroll the mouse wheel to zoom.

### Try it yourself

No `.md` file at hand? Make one in two minutes:

1. Right-click on the desktop → **New** → **Text Document**.
2. Rename it to `test.md` (delete the trailing `.txt`, keep `.md`).
3. Open it, paste the following, save and close:

   ```markdown
   # My first Markdown file

   This is plain text. **Bold**, *italic*, `inline code`.

   ## A small table

   | Name | Qty |
   |---|---|
   | Apple | 3 |
   | Banana | 5 |

   > A block quote.

   - First list item
   - Second list item
   ```

4. Open `test.md` in MD Reader: the heading, table and list are all typeset automatically.

---

## 3. Installation

### 3.1 What you receive

| Form | What it looks like | Notes |
|---|---|---|
| Folder version (common) | A folder containing `mdreader.exe` and a `web` folder | **The `web` folder must stay next to the exe**; do not take the exe alone |
| Single-file version | Only one exe file | Just double-click it |

> If a colleague sent you only an exe and it will not start, the `web` folder is probably missing — ask for the complete folder.

### 3.2 Installation steps (Windows 10 / 11)

MD Reader **needs no installer**:

1. **Choose a location**, for example `D:\Tools\MD Reader\`, or a USB drive (works on any Windows PC you plug it into).
2. **Copy the whole folder** there.
3. **Double-click `mdreader.exe`** to start.
4. On first launch, one of two things may happen:

   **Case A: the blue "Windows protected your PC" window appears**
   This is Windows' routine warning for programs from unknown sources, not a virus warning. Click **More info** → **Run anyway**. It usually will not appear again.

   **Case B: a missing WebView2 message, or a blank window**
   Your computer lacks the Microsoft web rendering engine MD Reader depends on. Search the web for **"WebView2 Runtime download"**, go to the official Microsoft site (developer.microsoft.com), download the **Evergreen Bootstrapper**, install it, and restart MD Reader. Windows 10/11 usually ships with this component already.

5. **(Optional) Create a desktop shortcut**: right-click `mdreader.exe` → **Send to** → **Desktop (create shortcut)**.

### 3.3 Uninstalling

Simply **delete the whole folder**. Nothing is left behind (the config file lives in the folder and is deleted with it).

### 3.4 Make .md files open in MD Reader on double-click (optional)

1. Right-click any `.md` file → **Open with** → **Choose another app**.
2. Click **More apps** → scroll to the bottom → **Look for another app on this PC**.
3. Select `mdreader.exe`.
4. Check **"Always use this app to open .md files"** → OK.

### 3.5 Command line and single instance (for tinkerers)

- `mdreader.exe D:\docs\report.md` — open the given file directly.
- `mdreader.exe D:\docs` — open the given folder directly.
- When MD Reader is already running, launching the exe again or double-clicking a `.md` file **does not open a second window**; it opens a new tab in the existing window.

---

## 4. Opening files

Five ways; pick any:

| Method | How |
|---|---|
| Drag and drop (easiest) | **Drag a `.md` file into the MD Reader window** and release |
| Menu | **File → Open**, or press `Ctrl+O`, then double-click the file in the dialog |
| Open a whole folder | **File → Open Folder**, or press `Ctrl+Shift+O`; a file list appears on the left, click to open |
| Double-click a file | After setting the default app as in 3.4, double-click any `.md` file |
| Recent files | The **Recent** tab in the left sidebar; click to reopen (up to 12 entries) |

Notes:

- On startup, MD Reader **restores the tabs you had open** and the window size.
- The empty window shows two large buttons: **Open Markdown File** and **Open Folder**.
- After opening a folder, the **Refresh** button at the top of the Files tab re-reads the folder when files were added or removed.

---

## 5. Interface tour

With a file open, the window is divided into these areas:

```
┌──────────────────────────────────────────────────┐
│ Menu bar: File  Edit  View  Help                  │
├──────────────────────────────────────────────────┤
│ Toolbar: [Open][Folder][Reload] … [Edit][Track]…  │
├──────────────────────────────────────────────────┤
│ Tabs:  FileA ×   FileB ×   +                      │
├──────────┬───────────────────────────────────────┤
│ Sidebar  │                                       │
│ Files /  │           Reading area (content)       │
│ Outline  │                                       │
│ /Recent  │                                       │
├──────────┴───────────────────────────────────────┤
│ Status bar: words · lines · estimated read time   │
└──────────────────────────────────────────────────┘
```

### 5.1 Menu bar

| Menu | What is inside |
|---|---|
| **File** | Open, Open Folder, New, Save, Save As, Print / Export PDF, Export DOCX, Close Tab, Quit |
| **Edit** | Edit / Preview toggle, Tracked Edit, Revision Mode, Find, Replace, Insert Image, Embed Images, Extract Images, Repair Image Paths |
| **View** | Toggle Sidebar, Document Outline, Show Line Numbers, Toggle Theme, Zoom In, Zoom Out, Reset Zoom, Reload |
| **Help** | Shortcut Settings, About MD Reader |

> **Undo (`Ctrl+Z`)** and **Show Marks (`Ctrl+Shift+M`)** are not in the menus; use the shortcut and the toolbar button respectively.

### 5.2 Toolbar buttons (left to right)

| Button | Function |
|---|---|
| Open | Open a file (same as `Ctrl+O`) |
| Folder | Open a folder (same as `Ctrl+Shift+O`) |
| Reload | Re-read the current file (when it changed elsewhere; same as `F5`) |
| Pencil (Edit) | Enter edit mode: type on the left, live preview on the right (same as `Ctrl+E`) |
| Tracked Edit | Click a paragraph in the content to edit it in a large pop-up window (same as `Ctrl+Shift+E`) |
| Revision Mode | Keep "original / new" comparisons when editing; accept or reject (same as `Ctrl+Shift+R`) |
| Marks | Show / hide revision and comment marks (same as `Ctrl+Shift+M`) |
| Image | Insert an image (embedded into the document): at the cursor in Edit / Tracked mode, appended to the end in Reading mode (same as menu **Edit → Insert Image…**) |
| Sidebar | Show / hide the left sidebar (same as `Ctrl+B`) |
| Outline | Open the Outline page in the sidebar (same as `Ctrl+T`) |
| Sun / Moon | Toggle dark / light theme (same as `Ctrl+D`) |
| − 100% + | Zoom out / current zoom (click to reset to 100%) / zoom in |
| Printer | Print / Export PDF (same as `Ctrl+P`) |

### 5.3 Tabs

- Each opened file gets a tab, like a browser.
- Click a tab to switch; click the **×** on a tab to close it.
- **Drag tabs left or right to reorder them.**
- **Drag a tab out of the tab bar and release to tear it off into a separate window** (like Chrome — leaving the tab bar is enough, no need to drag outside the window): the file opens in a new window and the tab closes in the original one. Unsaved changes must be saved first (you get a hint); a single remaining tab cannot be torn off.
- When there are unsaved changes, a **●** dot appears on the tab; closing it directly asks for confirmation.
- The **+** button at the end of the tab bar is "Open File".
- `Ctrl+Tab` / `Ctrl+Shift+Tab` switch to the next / previous tab.

### 5.4 Left sidebar

The sidebar has three tabs at the top; **Outline is shown by default**:

| Tab | Contents |
|---|---|
| **Outline** | Lists every heading in the current document; click one to jump to that section |
| **Files** | After opening a folder, lists the files in it; click one to open (switches to this tab automatically when a folder is opened) |
| **Recent** | Files you opened recently (up to 12); click one to reopen |

> A narrow strip on the sidebar edge collapses / expands the sidebar (same as `Ctrl+B`).

### 5.5 Reading area

- The main content area; scroll with the mouse wheel.
- Click an image to view it full screen; press `Esc` to exit.
- Hover over a code block and a **Copy** button appears; click to copy the code.
- Diagrams have zoom controls in the bottom-right corner (− / + / percentage / ⟲ reset); drag to pan.
- A **reading progress bar** runs along the top of the window.

### 5.6 Right comment margin (only when there are revisions or comments)

When the document contains revisions or comments, a column of cards appears to the right of the content, showing suggestions and comments with **Accept / Reject / Resolve / Delete** actions.

### 5.7 Status bar (bottom)

Shows the current document's **word count, line count and estimated reading time**.

---

## 6. Reading features

### 6.1 Supported Markdown elements

| Element | Syntax example |
|---|---|
| Headings (levels 1–6) | `# H1`, `## H2`, `### H3` |
| Bold / italic / strikethrough | `**bold**`, `*italic*`, `~~strike~~` |
| Inline code | `` `code` `` |
| Code block (syntax highlighted) | ```` ```python ```` … ```` ``` ```` |
| Ordered / unordered / nested lists | `1.`, `-`, indent two spaces for a sub-level |
| Task lists | `- [ ] todo`, `- [x] done` |
| Tables (alignment supported) | `| Name | Qty |` plus a separator row |
| Quotes | `> quoted text` |
| Links / autolinks | `[text](https://…)`; a bare URL also becomes a link |
| Images | `![alt](pic.png)` or the embedded form (see section 9) |
| Horizontal rule | `---` |
| Footnotes (lite) | `text[^1]` plus `[^1]: note` |
| Centered paragraph | `:::center` … `:::` |
| Raw HTML | Sanitized; common tags (tables, centering, sup/sub) work |
| Math | `$inline$`, `$$display$$` |
| Diagrams | ```` ```mermaid ```` code block |

### 6.2 Code blocks

- Syntax highlighting is automatic.
- Hover over a code block: a **Copy** button appears in the top-right corner.

### 6.3 Images

- Click an image in the content to view it full screen; press `Esc` or click again to exit.

### 6.4 Diagrams (Mermaid)

- Written in ```` ```mermaid ```` code blocks and drawn automatically.
- Ships the complete Mermaid v11 engine (embedded offline, the same engine tools like opencode use): **flowcharts** (`flowchart` / `graph`, including subgraphs, node shapes and edge styles), **state diagrams** (`stateDiagram-v2` / `stateDiagram`: transitions, `[*]` start / end, composite states, notes, choice / fork / join, `direction`), plus sequence, class, ER, gantt, pie, mindmap, timeline and every other diagram type Mermaid supports.
- Rendered with the Mermaid default theme: light purple rounded nodes, smooth curved edges, edge labels on light backgrounds, note boxes; layout is computed by Mermaid's official dagre algorithm.
- Zoom controls in the bottom-right corner: **−** out, **+** in, percentage, **⟲** reset.
- Hold and drag to pan.
- When a search hits diagram source, MD Reader automatically expands that source for you (see 7.3).

### 6.5 Math (KaTeX)

- Built-in **KaTeX 0.19.1** with full LaTeX syntax, including commands such as `\mathsf`, `\binom` and `\underbrace`.
- `\tag` numbering is supported; duplicated `\tag`s in one formula (e.g. `\tag{15}\tag{15}`, common in PDF/Word conversions) are deduplicated automatically, keeping the first number.
- `$...$` formulas inside HTML tables / HTML blocks produced by conversion tools (MinerU, docvortex, etc.) are also rendered.
- No degraded math rendering: in very large documents, formulas near the viewport are still rendered with KaTeX.

### 6.6 Adjusting the display

| What you want | How |
|---|---|
| Zoom in / out | Hold `Ctrl` and scroll the wheel; or `Ctrl+=` / `Ctrl+-` |
| Reset to 100% | Press `Ctrl+0`, or click the percentage in the toolbar |
| Dark / light theme | Press `Ctrl+D`, or click the sun / moon icon in the toolbar |
| Hide the sidebar (wider content) | Press `Ctrl+B` |
| Show line numbers in Reading mode | Menu **View → Show Line Numbers** — each paragraph shows the source-file line number on its left (hidden when printing / exporting PDF) |
| Jump to a section | Press `Ctrl+T` for the outline, click a heading |

> Theme, zoom level, window size and sidebar state are remembered for next launch.

### 6.7 Very large documents

- Documents over **300 KB** are rendered with a **segmented sliding window**: only paragraphs near the screen are kept; the rest are equal-height placeholders, so memory use is bounded.
- A 3 MB document opens in about 0.2 s; scrolling loads content on demand (tens of milliseconds).
- Printing / exporting PDF / DOCX first expands the whole document automatically (a few seconds for large files, with a progress hint), then restores.
- For documents over 20,000 lines, edit mode hides the line-number gutter; editing itself is unaffected.

---

## 7. Search and replace

### 7.1 Find

1. Press `Ctrl+F`; a search box appears at the top of the window.
2. Type the text; all matches are highlighted and a "match X of N" count is shown.
3. Press `Enter` for the next match, `Shift+Enter` for the previous one.
4. Press `Esc` to close the search box.

### 7.2 Replace

Press `Ctrl+H` (or click the expand button in the search box) to reveal a "Replace with" field; replace the current match or **Replace All**.

### 7.3 Cannot see a match?

- If the match is inside **diagram source**, MD Reader automatically expands that source; it collapses again when you jump away or close the search box.
- If the match is deep inside a very long document, press `Enter` a few more times or check the scrollbar position.

---

## 8. Editing documents

### 8.1 Edit mode (edit the whole document)

Press `Ctrl+E` (or click the pencil icon in the toolbar):

- **Type on the left, live preview on the right**; the two panes scroll together.
- The editor has a **line-number gutter** (hidden for documents over 20,000 lines).
- A **formatting toolbar** above the input lets you apply common formats with one click:

  | Button | Function | Example |
  |---|---|---|
  | **B** / *I* / ~~S~~ | Bold / italic / strikethrough | `**text**`, `*text*`, `~~text~~` |
  | `</>` | Inline code | `` `code` `` |
  | H2 | Heading | `## Heading` |
  | ❝ / •— / 1.␍ | Quote / bullet list / numbered list | `> quote`, `- item`, `1. item` |
  | Link | Insert a link; paste an address after selecting text | `[text](url)` |
  | Image | Pick a local image and **embed it in the document** (the original travels with the file) | `![image](mdr-media://…)` |
  | Center | Center the selected paragraph | `:::center … :::` |
  | Table / Code block | Insert a table template / code fence | — |

  Click the same button again to remove the format (bold, lists, centering and code fences all toggle).
- **Made a mistake?** Press `Ctrl+Z`; up to **10 steps** can be undone (toolbar actions included).
- Unsaved changes show a **●** dot on the tab.
- Save: `Ctrl+S`; Save As: `Ctrl+Shift+S`; New: `Ctrl+N`.

### 8.2 Tracked edit (edit one paragraph)

Press `Ctrl+Shift+E` (or click "Tracked Edit" in the toolbar):

1. Hover over the content; editable paragraphs highlight. **Click** the one to edit.
2. A large pop-up opens with that paragraph's text; edit it directly.
3. The top-right corner adjusts the **window size** (− / +) and **text size** (A− / A+).
4. The pop-up also has a **formatting toolbar** (bold, lists, links, images, centering, etc.) for one-click formatting.
5. Click **Save** when done, or **Cancel** to discard.
6. `Ctrl+Z` inside the pop-up undoes changes **in the pop-up only**; the rest of the document is untouched.
7. **`Ctrl+V` pastes screenshots** in the pop-up too (the original image is embedded in the document).
8. In **revision mode**, the pop-up also shows a **+ Comment** button so you can attach a comment to that paragraph.

### 8.3 Revision mode (reviewing)

Press `Ctrl+Shift+R` (or click "Revision Mode" in the toolbar):

- In revision mode, editing a paragraph with **tracked edit** does not overwrite the original; it creates a **revision** (original / new comparison).
- **Comment cards** appear in the right margin; each card lets you:
  - **Accept**: replace the original with the new text;
  - **Reject**: keep the original;
  - **Reply**: append a reply to a comment;
  - **Resolve**: mark the comment as handled;
  - **Delete**: remove the comment.
- The **Marks** toolbar button (`Ctrl+Shift+M`) shows / hides revision and comment marks; shown by default.
- Revision and comment data is **embedded at the end of the `.md` file** (a ```` ```mdr-rev ```` data block), so it travels with the file. Legacy `.rev.json` sidecar files are still read.
- Remember to press `Ctrl+S` so revisions and comments are written to the file.

---

## 9. Images: embed, paste, extract, repair

MD Reader supports two ways of using images: **referencing external image files** (the classic style) and **embedding the original image in the document** (like Word; recommended).

### 9.1 Insert / paste images (embedded)

- **Edit mode / tracked edit**: press `Ctrl+V` to paste a screenshot, or click the "Image" button in the formatting toolbar to pick a local image.
- **Reading (preview) mode**: `Ctrl+V` also works, as does the **Image button in the main toolbar** (menu **Edit → Insert Image…**) — the image is embedded and **appended to the end of the document** (with a hint); press `Ctrl+S` to save.
- The original image is written into the `.md` file itself, so sending the file, switching computers or archiving keeps the image. The file grows (about 1.3× the image size).
- The content shows a short reference `![image](mdr-media://…)`; the actual image data lives in a media block at the end of the file.
- Supported formats: png, jpg/jpeg, gif, svg, webp, bmp, ico, avif; a single image must be no larger than **25 MB**.
- Inserting the same image again is deduplicated automatically; the file does not double in size.

### 9.2 Convert existing images to embedded

Menu **Edit → Embed Images…**: converts the document's existing local image references (`![alt](pic.png)`) to embedded images in one go, so moving the file no longer depends on external images.

### 9.3 Extract embedded images

Menu **Edit → Extract Images…**: the reverse operation — writes embedded images back into the document's folder and changes the content back to path references.

### 9.4 Images lost after moving the file?

- **Automatic repair**: if images are referenced as external files and you move the `.md`, MD Reader **tries to find them automatically** on open — it searches the current folder and the old locations of recently opened documents with the same name, by file name. If found, the image is copied into the document's folder and the path is fixed.
- **Manual repair**: if nothing is found you get a hint; use **Edit → Repair Image Paths…** and pick the folder where the images now live.
- To never lose images when moving files again, use **Edit → Embed Images…** to write them into the document.

### 9.5 Compatibility notes

- Documents using the old style (external image references) open and save as usual and are **never converted automatically**.
- Documents whose content contains `mdr-media://…` need **MD Reader 1.11.0 or later** to display images; older versions or other Markdown apps may not show them, but no data is lost.
- Do not hand-edit the media block (`<!-- mdr-media: … -->`) at the end of the file; a broken block loses images. Use the menu commands above instead.

---

## 10. Export to PDF and Word

### 10.1 Export PDF

- Press `Ctrl+P` (or click the printer in the toolbar), choose a save location, and a PDF is generated and opened automatically.
- Layout: **A4, no headers or footers, background colors kept** — good for sharing or printing.
- Only the document content is exported: menu bar, toolbar, tabs and the editor do not appear in the file.
- Oversized diagrams are scaled down to the page width in the PDF instead of being clipped.

### 10.2 Export Word (.docx)

- Menu **File → Export DOCX…**, choose a save location, and a Word document is generated and opened automatically.
- Preserved: headings, bold, italic, lists, tables, images and links; you can keep editing in Word.
- Diagrams (Mermaid) are converted to PNG images and embedded.
- Two small notes:
  1. The Word format does not support SVG images; SVG images in the document are replaced by a line of gray explanatory text. Use "Export PDF" when you need the images.
  2. For long documents you do not need to scroll through the whole file first — the program waits for images and diagrams to finish rendering (a few seconds each at most); just click export.

---

## 11. Settings and data

### 11.1 Config file

- All settings are stored in **`mdreader.config.json`** next to the exe (portable semantics: it travels with the folder).
- Remembered: theme, zoom level, window size, sidebar state, open tabs from last session, recent files (up to 12).
- **Reset to defaults**: close MD Reader, delete `mdreader.config.json`, and reopen (the recent list is cleared too).

### 11.2 Shortcut settings

- Menu **Help → Shortcut Settings**: view and change every shortcut.
- If you break something, click **Reset All to Defaults**.

### 11.3 About

- Menu **Help → About MD Reader**: shows the application name and current version.

### 11.4 Privacy

- Fully offline: no network access, no uploads, no data collection.

---

## 12. Keyboard shortcuts

| Shortcut | Function |
|---|---|
| `Ctrl+O` | Open file |
| `Ctrl+Shift+O` | Open folder |
| `Ctrl+N` | New file |
| `Ctrl+S` | Save |
| `Ctrl+Shift+S` | Save As |
| `Ctrl+F` | Find |
| `Ctrl+H` | Find and replace |
| `Ctrl+Z` | Undo (up to 10 steps) |
| `Ctrl+E` | Edit / preview toggle |
| `Ctrl+Shift+E` | Tracked edit (edit one paragraph) |
| `Ctrl+Shift+R` | Revision mode |
| `Ctrl+Shift+M` | Show / hide revision and comment marks |
| `Ctrl+W` | Close current tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+B` | Show / hide sidebar |
| `Ctrl+T` | Document outline |
| `Ctrl+D` | Dark / light theme |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / out / reset to 100% |
| `Ctrl+wheel` | Zoom in / out |
| `Ctrl+P` | Print / Export PDF |
| `F5` | Reload current file |
| `Esc` | Close search box / exit full-screen image / close dialog |

> Every shortcut can be viewed and changed in **Help → Shortcut Settings**.

---

## 13. FAQ

### Double-clicking mdreader.exe does nothing / it flashes and closes

1. Make sure the `web` folder is **in the same folder as `mdreader.exe`** (required for the folder version).
2. Right-click `mdreader.exe` → **Run as administrator** once.
3. If antivirus software blocks it, add the MD Reader folder to the antivirus **allow list / trusted zone**.
4. Try another location (for example move it from the Downloads folder to `D:\Tools\`; some systems restrict programs running from Downloads).

### Missing WebView2 message / blank window

Your computer lacks Microsoft's WebView2 component. Search for **"WebView2 Runtime download"**, install it from the official Microsoft site, and restart MD Reader. See [3.2 step 4](#32-installation-steps-windows-10--11).

### Chinese text looks garbled

MD Reader detects common encodings (UTF-8, GBK, etc.) automatically and rarely gets it wrong. If it still is garbled:

1. Open the file in Notepad, use **Save As** with encoding **UTF-8**, and save.
2. Back in MD Reader, press `F5` to reload.

### Images do not show

- The image files and the `.md` file should normally be **in the same folder** (or at the relative location written in the document).
- Check the image syntax, e.g. whether the file name in `![alt](pic.png)` matches the actual file (case matters).
- If the content contains `mdr-media://…`, the image is **embedded** and travels with the document, independent of external files; older MD Reader versions or other Markdown apps may not display it — use **1.11.0 or later** (no data is lost).
- **Moved the `.md` file to another folder and images disappeared?** MD Reader tries to find them automatically on open; if it cannot, use **Edit → Repair Image Paths…** and pick the folder where the images now live. To never lose images again, use **Edit → Embed Images…**.

### Diagrams / formulas show up as code

The diagram or formula syntax has an error, so MD Reader could not parse it and shows the raw text. Common causes:

- A diagram code block must start with ```` ```mermaid ````; formulas use `$...$` (inline) or `$$...$$` (on its own line).
- Check that brackets and braces are paired; check command spelling (e.g. `\binom`, `\underbrace`).
- Formulas are rendered by the built-in KaTeX (full LaTeX syntax and `\tag` numbering); if a formula still shows as raw text, a command is usually misspelled or does not exist.
- Duplicated `\tag`s in one formula are deduplicated automatically, keeping the first number.
- Press `F5` to reload after fixing.

### Search says "N matches" but I cannot see them

- If the match is inside **diagram source**, MD Reader expands that source for you; it collapses when you jump away or close the search box.
- If the match is deep inside a very long document, press `Enter` a few more times or check the scrollbar position.

### Will very large md files (several MB) lag?

No. Documents over 300 KB use segmented sliding-window rendering with bounded memory; a 3 MB document opens in about 0.2 s. Printing / exporting first expands the whole document automatically (with a progress hint).

### Saving fails / the file is in use

- The file may be open in another program (Word, a cloud-sync tool). Close it and save again.
- The file may be read-only: right-click it → Properties → clear "Read-only".
- Try **Save As** (`Ctrl+Shift+S`) to another location.

### The UI looks wrong / I broke the settings and want defaults back

Close MD Reader, delete **`mdreader.config.json`** from its folder, and reopen. Default settings are restored (the recent list is cleared too).

### Does the software secretly go online / upload my files?

No. MD Reader runs fully offline: no network access, no uploads of any kind.

### Updated to a new version but cannot find the new features

First check the **version number** at the right end of the title bar — if you launched an old exe from an old folder, the new features are simply not there. From v1.13.0 the program verifies at startup that the UI assets match the program version and warns on mismatch (you may be running a stale, partially built file). Once the version is confirmed, see the sections above for each feature; if it still does not show up, press `F5` to reload.

---

## 14. For developers

### Build and run

```bash
cargo build --release        # output: target/release/mdreader.exe
cargo run --release          # or: mdreader.exe [file|folder]
cargo test                   # unit tests + contract checks (21 tests)
mdreader.exe --selftest      # runs all UI self-checks inside real WebView2; writes selftest-result.json to the config dir
```

Portable deployment: put `mdreader.exe` and the `web/` directory together.

### Architecture

```
mdreader.exe (Rust)
├── tao        window / event loop
├── muda       native menu bar (actions → __mdr.menu(id))
├── wry        WebView2 host
│   ├── custom protocol mdreader:// → inlined asset service (no HTTP cache issues)
│   ├── IPC    window.ipc.postMessage → bridge RPC
│   └── init script web/js/pywebview-shim.js (emulates pywebview.api Promise semantics)
├── web/       front-end assets (byte-identical to the Python edition, enforced by parity tests)
└── COM        ICoreWebView2_16::PrintToPdf → A4 PDF export without headers/footers
```

### Conventions

- `INVENTORY.md` is the full porting contract: RPC signatures / return shapes / side effects, encoding chain, extension sets, menu table, config defaults and migration, self-test protocol. Check it before changing behavior.
- Encoding chain: utf-8-sig → utf-8 → gb18030 → utf-16 → latin-1.
- Self-test result JSON: `phase: "final"`, `total: true`.

### Release highlights (user-visible)

| Version | Content |
|---|---|
| v1.16.0 | Mermaid rendering upgraded to the full Mermaid v11 engine (embedded offline): diagrams now look the same as in tools like opencode; sequence, class, gantt, pie, mindmap and all other Mermaid diagram types render too |
| v1.15.0 | Mermaid layout rework: layer-skipping edges run along lanes beside nodes (never across them); anchors spread by the other endpoint's position and skip edges fan out from the node's side so lines no longer clump; notes honour left/right placement; edge labels avoid other edges |
| v1.14.0 | Mermaid rendering upgrade: curved edges, back edges loop around the side, layer-skipping edges thread node gaps, layer ordering cuts crossings; Mermaid default theme palette (light purple nodes, label background boxes) |
| v1.13.1 | Fix: `stateDiagram-v2` state diagrams showed as plain source — the built-in renderer now supports state diagrams (composite states, start/end, notes, choice) |
| v1.13.0 | Line numbers in Reading mode (View → Show Line Numbers); "Insert Image" button in the main toolbar; version-consistency check at startup (guards against stale UI assets) |
| v1.12.2 | Fixes: tab × close not working; "forbidden" cursor during tab drag |
| v1.12.0 | Sidebar reordered to Outline / Files / Recent with Outline shown by default; tabs can be torn off into separate windows (Chrome-style) |
| v1.11.4 | Fix: embedded images / revisions lost when reopening a document in the same process |
| v1.11.3 | Paste images in preview mode with `Ctrl+V` (appended to the end + hint) |
| v1.11.2 | Paste images with `Ctrl+V` in tracked edit |
| v1.11.1 | Auto-recover images after moving the `.md`; manual image-path repair |
| v1.11.0 | Embed original images in the document (`mdr-media://`); embed / extract menu commands |
| v1.10.0 | Segmented sliding-window rendering for very large documents (300 KB threshold) |
| v1.9.x | Full KaTeX 0.19.1 formulas, duplicate `\tag` dedup, formulas inside HTML tables |
| v1.8.x | Mermaid diagrams converted to PNG in DOCX export |
| v1.7.x | Undo inside tracked edit, comment replies, DOCX export |
| v1.6.0 | Formatting toolbar |
| v1.5.x | Click-to-enlarge images, resizable tracked-edit window |
| v1.4.0 | Tab drag reordering, miniTeX enhancements |
| v1.3.x | Find match count, undo stack, diagram-source expansion in search |
| v1.2.0 | Revision data embedded in the md, Word-style right margin comment cards |
| v1.1.0 | Revision / comment mode |
| v1.0.x | Split-view edit mode, tracked edit, shortcut settings, single instance |

---

*This README corresponds to MD Reader v1.16.0. If you have a newer version, minor button positions may differ; the actual interface is authoritative.*
