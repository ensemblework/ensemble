# 32 · Files

Keep original documents in **Files**, preview supported formats, and attach them to tasks, pages or messages. Upload a file directly, or choose **Add from your apps** to import through a connected account.

Open a file to preview it, download the original, attach it to a page or use the supported edit and conversion actions. Files that cannot be previewed still show their details and a download action.

A completed upload refreshes the Files list even when the live connection is offline. Live updates also show files added, edited or moved to Trash in another tab, by the assistant or by an editor. The grid draws 60 files at a time, with **Show more** for the rest. **Move to Trash** offers Undo to the space's owner, who can also restore the file from Trash. With view-only access to a shared space, files can be opened and downloaded, without Upload, Add from your apps, dropping files, Make a page, Attach, Move to Trash or spreadsheet editing.

## 1. What each kind of file can do

| File | Preview and actions |
| --- | --- |
| PDF | Read pages, use Full screen, annotate, or convert to a page and export back |
| Word (.docx) | Reading or page view; precise assistant text edits; page conversion and export back |
| PowerPoint (.pptx) | Preview or Present; annotate slides; precise assistant text edits |
| Excel (.xlsx, .xlsm), CSV and TSV | Grid with sheets where applicable; supported cell and row edits |
| Older spreadsheets (.xls, .ods, .numbers) | Preview; choose **Make an editable .xlsx copy** before editing |
| Images | Preview common formats; annotate PNG, JPEG, GIF, WebP, AVIF and BMP; SVG stays an image rather than active page content |
| Text and code | Read or convert to a page; the assistant can make exact text edits |
| Audio and video | Use the browser's player |
| Other documents | Read details and download; follow the format suggestion when preview is unavailable |

### Present slides or use Full screen

Choose **Present** on a slide deck to start at the selected slide. Hidden PowerPoint slides are skipped. Arrow keys, Space, PageDown, Enter or N move forward; left/up, PageUp, Backspace or P move back. Home and End jump to the ends. On touch screens, swipe sideways. F toggles browser fullscreen; Esc ends the presentation.

Other supported viewers offer **Full screen** with their current zoom and unsaved edits. Esc or the close button returns to the file. If browser fullscreen is unavailable, the viewer uses an in-page layer.

### Annotate a PDF, a picture or a slide deck

With drawing on in your space, a pen (Apple Pencil, S Pen, a laptop pen) writes and highlights on the pages of a PDF, a picture or a PowerPoint deck as soon as it touches them; a finger and a mouse still scroll and select. **Annotate** on the file's bar lets a mouse or a finger draw too; press it again or Esc to stop. The tools (pen, highlighter, eraser, lasso, colours, undo) float over the top of the preview once a pen is seen or Annotate is on.

Marks stay on their page when you zoom, scroll, or the window changes size. They are kept with the file in Ensemble, not in the file: the original downloads unchanged and no new file appears in Files. Anyone who can open the file sees its marks; anyone who can edit it draws. The pen draws as thick on a phone photo as on a PDF. When the original changes after marks were made, a line above the preview says so, since they may no longer line up; the same line says when marks are not saved yet, or when drawing is turned off in your space.

### Edit a spreadsheet

Choose **Edit**, change cells, then **Save**. Saving keeps your sheet, selection and scroll. If a newer version was saved after you opened the file (in another tab, or by the assistant), Save says so and keeps your edits: **Reload** shows the newer version, and **Keep mine** saves yours over it. In an .xlsx, Keep mine writes the cells you changed into the newer version; it is not offered when you added or deleted rows, or when the newer version has rows added or removed, since the cells would land in the wrong rows: reload and make the edits again. While there are unsaved edits, closing the tab, Back, links and the command palette ask first, and Make a page, Attach and Move to Trash wait.

### Read a Word document

Narrow previews default to **Reading view**, where text flows in one column. Choose **Page view** for the original page geometry, Fit width and zoom. This changes only the preview, not the file or its exports.

## 2. Limits

| Limit | Hosted account | Desktop or local server |
| --- | --- | --- |
| Files kept across all spaces | 20 | No account file-count limit |
| Combined stored size | 100 MB | No account total-size limit |
| One file | 25 MB | 100 MB |
| Image displayed inside a page | 2 MB | 2 MB |

Removed files do not count toward the account allowance. Empty files, programs and raw binaries are refused. A refused upload stays in the upload list with its reason. A server-wide storage limit can also prevent uploads.

Each upload has its own row with progress (new versions too) and **Cancel**. Leaving the screen or closing the tab while files are uploading asks first.

### Skip or replace duplicates

When a picked file matches existing content or a name, choose **Skip**, **Keep both**, or **Replace** where the name matches different content. An exact copy is skipped. Replace keeps the existing file identity, so attached pages show its new content. Picking the same file twice in one batch adds it once. Closing the question skips the matches and still uploads the other files; files dropped while it is open join it.

## 3. Bringing files in from apps

Open **Files → Add from your apps**, or use `/file` on a page. Choose the source and file, then import it. Connecting an app or running Sync people does not bring files in by itself.

| Source | What it imports |
| --- | --- |
| Google Drive | Files; Google Docs as Word, Sheets as Excel, Slides as PowerPoint and Drawings as PDF |
| Gmail | Email attachments |
| OneDrive | Files |
| Outlook | Email attachments |
| Dropbox | Files, with Paper as Markdown |
| Box | Files |

The picker shows whether each source is ready, needs permission or is disconnected, and follow its steps to the relevant connection setting. Apps this server has not set up share one line; its ⓘ says that whoever runs the server registers each app once. Google Drive access may cover only files created or picked through Ensemble; use **Pick from Google Drive** or request the broader search permission when offered.

Imports use your own connection and accept files up to 25 MB. Importing the same item again returns the stored copy and says it is already in Files. If Google cannot export a large file directly, Ensemble uses its download link where available or explains how to download and upload it yourself.

## 4. Pages

**Make a page** (or **Convert to a page** for PDF and Word) names the page after the document's first heading, or the file name when it has none. On a file that already has pages, it lists them with **Open page** and makes another only when asked.

To attach a file to a page, type `@` and its name, use `/file`, or drop or paste the file. It appears as a resizable preview card. Choose **Open** for the full viewer. Removing the card leaves the original in Files.

PDF and Word cards scroll inside their frame. Slide cards keep previous and next controls. Scrolling at a card's edge continues into the page. A shared page or public link can preview only the files that page currently mentions.

### Images in pages

Use `/image`, or paste or drop a PNG, JPEG, GIF or WebP. Images appear in the page at the insertion point. SVG and other file formats become cards. A progress placeholder is replaced by the finished image as one undoable step.

An image must be at most **2 MB (2,097,152 bytes)**, no more than **16,384 pixels on either side**, and at most **40 megapixels**. Damaged images are refused. Images are not automatically compressed or resized. For a larger image, choose **Attach as file** or use `/file` to keep it as a card.

Visitors to a single shared page or public link cannot upload images. Space access and file limits still apply.

### Adjust or remove a page image

Select an image to align it left, center or right; choose 25%, 50%, 75%, 100% or Original width; or edit its alt text. Drag either side handle to resize while keeping its proportions. On the keyboard slider, arrows change width by 5%, and Home or End chooses 10% or 100%.

Each change is undoable. Backspace, Delete or the remove button takes the image off the page while keeping its file in Files. Deleting that file shows **Image unavailable** on pages; restoring it from Trash brings the image back. Duplicated pages and templates share the same file.

Images count toward the hosted file and size allowances. Copying one to a page in another space can leave it unavailable there. There is no image picker for existing Files, caption, crop, rotation or replace-in-place control.

### Export a page or convert back

Use **Download** on a page, task, meeting note or skill to choose PDF, Word, Markdown, web page or plain text. Formatting and tables are preserved where supported. Plots, diagrams and pictures on the page are drawn in supported visual exports; unavailable or non-picture attachments become named links. Plain text names them with links.

A page converted from PDF or Word offers **Export back** under **With the original's formatting**. It keeps the original's page setup and supported styling. PDF maps fonts to standard equivalents; Word reuses the original package. Images in a Word original remain in that original rather than being imported into the editable page.

When PDF's standard fonts cannot draw the text, browser Download opens the web-page version for printing. An assistant's server-generated PDF instead refuses those characters; use Word.

## 5. Agents, the assistant and editors

Attach files to the task page, project page, message or task tags. Agents receive originals, including the source file behind a converted page. The selected model or agent decides what it can read; Ensemble does not run OCR. See [Agents and attachments](38_AGENT_READABLE_FILES.md) for delivery and format limits.

The assistant can find files by name or summary, open originals, make supported precise edits, convert files to pages and export pages to Files. Original edits and exports wait for **Apply**. A stale edit is refused so it cannot overwrite a newer file.

Messages accept up to eight files. The attach button chooses saved Files; import remote files before attaching them there. Node reads files on its owner's messages. An MCP-connected editor can read or upload files but cannot edit an original or delete one.

### Evidence from agent runs

Runs can attach screenshots, video, traces, reports, logs and other files as evidence. These are separate from ordinary Files: they do not count toward its account limits or appear in its search.

Evidence allows up to **100 files per run**, each at most **100 MB**. Credential files, links and files containing saved secret values are refused. Local copies are removed 30 days after the run; a node's own captures expire 30 days after their last change.

With `ensemble evidence off`, only the description reaches the web. A held capture stays on the computer until its owner previews and releases or discards it. Released evidence shown in a message follows that message's audience; held previews remain owner-only.

## 6. Limitations

- Scanned PDFs have no searchable extracted text. Models receive the original and may read the scan themselves.
- Spreadsheet edits are refused when saving would lose charts, pivots, slicers, macros, controls, comments or workbook links. Workbooks over 15 MB cannot be edited here; a save accepts at most 20,000 cell changes.
- Sheets over 50,000 rows show their first 50,000 rows and cannot be edited. New rows append at the end. Typing into a formula cell saves the typed value; dependent values refresh when Excel opens the file.
- **Make an editable .xlsx copy** replaces the stored older-format spreadsheet. Values, formulas and sheets transfer, but some formatting, charts and pictures may not.
- Legacy Word and PowerPoint files, Apple Keynote and other unsupported formats need conversion for preview.
- Annotation is for PDFs, raster pictures and .pptx decks. Word, spreadsheets, audio, video, archives, code and text, SVG, HEIC and TIFF have none. Marks show on the file's own screen, not in a file card inside a page or while presenting. A PDF over 2,000 pages shows no marks.
- Audio and video play as they stream, but Ensemble does not understand their content or redesign slides.
- Picture thumbnails in the grid are made small in your browser, which still reads each picture once; the list itself comes whole.

File summaries are requested once when the file is first read, using the **Summarize files** model setting. Editing the file does not request a new summary. Summaries are at most 250 words and help search and agents identify the right file.

## 7. Items from connected apps

Files lists uploaded and explicitly imported documents only. Items Ensemble keeps from connected apps (messages, events, transcripts, issues, items attached to tasks and projects) have no page of their own: in Context's Artifacts tile, the graph, related records and search, one opens at its source in a new tab, and one with no source address shows as text.

A removed connected item leaves the relevant lists, task attachments, context and agent searches and is suppressed from later sync. Removed connected items are not in Trash. Attaching the same item again restores it.

Delete an uploaded document through Files instead of removing its extracted-text item. Space members see only shared item kinds, never the owner's private mail, chats or calendar.

## In the code

People bring common files into Ensemble, uploaded from their computer or imported from a connected app, then preview them, edit them where that makes sense, turn them into pages, attach them inside pages, and let the assistant and agents read them. Tests cover specific contracts with generated files and mocked providers, not perfect fidelity for every document or vendor account.

Code: `apps/hub-api/src/files/` (store, originals, extract and its worker, office-edit, page, page-image, import, attached), routes `apps/hub-api/src/routes/files.ts` and `routes/file-imports.ts`, web `apps/hub-web/components/files/`, `apps/hub-web/lib/files/`, `apps/hub-web/lib/api-files.ts`, `app/(hub)/files`, and in the page editor `components/editor/file-attach.ts` and `page-image.ts`. Formats: `packages/shared-types/src/files.ts`; images in pages: `packages/shared-types/src/page-images.ts`.

### 1. What each kind of file can do: implementation reference

The web screens (`components/files/`): the server's `documents` event refreshes the file lists and records (`fileListOrRecord` in `lib/api-files.ts`, from `components/live.tsx`); bytes and thumbnails are cached by hash, so an open file loads again only when its record has a new hash. The list draws `PAGE` (60) files at a time; grid pictures go through `useFileThumb` (`use-file.ts`), which reads the original once and keeps a copy redrawn to 480 px, not the original. Audio and video play from `GET /api/documents/:id/original` with byte ranges (`StreamedMedia`), and load the bytes instead on a shared page or public link, which need the share header. A preview keeps the version on screen until a new version's bytes arrive, so a save does not remount the viewer (`file-preview.tsx`). The sheet viewer edits the version it opened, sends its `sha256` as `expectedSha256`, and on 409 offers Reload or Keep mine. Unsaved sheet edits and running uploads register with `lib/leave-guard.ts`, which asks on closing, Back, links and the command palette. `useSpaceAccess().canEdit` hides every write action for view-only access. Uploads (`use-uploads.ts`) each have an `AbortController` for Cancel; rows carry the outcome, so there is no toast for it.

The table is `FILE_FORMATS` in `packages/shared-types/src/files.ts`. The format comes from the file name, never from the media type a browser or app claimed.

| Kind | Formats | Preview | Edit | Becomes a page | Agents read |
|---|---|---|---|---|---|
| PDF | pdf | Pages rendered with pdf.js (legacy build, so Safari and the macOS desktop app work); Full screen | Convert to a page first | In the browser; export back to PDF with the original's page size, margins, sizes and colours | Text of the first 300 pages |
| Word | docx | Reading view or page view | Assistant exact text replacements; page conversion for broader writing | In the browser; export back to Word into the original file (its styles, fonts, page setup, headers and footers) | Paragraphs, tables, headers, footers, notes |
| Slides | pptx | Ensemble's own slide renderer; Present | Assistant exact text replacements | None | Slide text and speaker notes |
| Spreadsheets | xlsx, xlsm | Grid with sheet tabs | Cells, rows; saved into the original file | None | Each sheet as CSV (2,000 rows per sheet) |
| | csv, tsv | Grid | Cells, rows; saved as CSV/TSV | Server: a table (first 200 rows) | The text |
| | xls, ods, numbers | Grid | After "Make an editable .xlsx copy" | None | No (agents are told to use .xlsx) |
| Images | png, jpg, gif, webp, avif, svg, bmp, ico | Image (SVG only as an image) | None | None | No text |
| Text | txt, md, log, tex | Text | Assistant exact text replacements | Server: Markdown keeps its structure and equations; a LaTeX document (any `.tex`, or a `.txt` whose first line opens one) its headings, lists, emphasis and equations ([02 §13](02_MODULE_INTERACTION_HUB_UI.md#paste-markdown-equations-and-latex)); other text as paragraphs | The text |
| Code | json, yaml, toml, xml, html, css, js/ts, py, java, go, rust, sql, shell and more | Code with line numbers | Assistant exact text replacements | Server: one code block in its language | The text |
| Audio, video | mp3, wav, m4a, ogg, flac, mp4, mov, webm | The browser's own player | None | None | No text |
| Not previewable | doc, odt, rtf, ppt, odp, key, heic, tiff, anything else except programs and raw binaries (refused, §2) | Details, how to make it previewable, Download | None | None | No (a warning says which format to save as) |

Every file, previewable or not, can be attached to pages and downloaded.

A file's own screen (`components/files/file-screen.tsx`) keeps Back to Files in the app bar. Its viewer toolbar holds the name (its size, pages, source and any notes about it behind the information icon), the viewer's own controls (page, zoom, fit, sheets; `Toolbar` in `viewers/shared.tsx` draws into the bar there), and the actions as icons (Convert to a page, Full screen or Present, Download, Attach to a page, Delete).

On a narrow screen the viewer's controls take a second row; on a phone Full screen or Present stays an icon and the other actions share a ⋯ menu, and on touch screens the bar's controls are 40 px. A PDF keeps an 8 px margin around its pages when the viewer is under 640 px wide.

Slides in a viewer under 640 px wide fill its width at the top with the slides in a row below; on a touch screen a sideways swipe on the slide moves to the next or previous one. Opening a file and its preview exposes a named loading status. Preview, conversion and export controls use the shared delayed local activity indicator; file transfers keep their measured byte progress.

**Annotation** (`components/files/annotate.tsx`, [build doc D5](stylus-drawing-build.md#d5-annotation); its context and hooks in `file-ink-context.ts`, which loads no ink code: the viewers draw the ink parts `FileAnnotation` hands them through the context (`parts`), so a file card in a page, and the page editor around it, never load the ink layer): `annotatable(format)` is true for a previewable PDF, `.pptx`, and the raster images png, jpg, jpeg, gif, webp, avif and bmp. `FileScreen` wraps such a preview in `FileAnnotation` whether or not the space has the `drawings` module (`useModuleOn("drawings")`, `enabled`), so the preview never mounts twice; with it on, that holds the ink layer's root (mode `pen` by default, `draw` while **Annotate** is pressed, `off` for view-only access), the file's drawing document (`GET /api/drawings/file/:id`, for the pages that already have ink and `sourceChanged`, read again on a `drawing.changed` notice for the file and when the drawing is made), and a status line above the preview. Every page's sync shares one read of the drawing for ten seconds and starts a page with no marks empty without reading it (`fileClient`; the copy the first stroke's `open` answers serves that page's first read only, and the next read of the drawing goes to the server); back online, back in view or with the stream reopened, while a page's ink is on screen, a new read of the drawing goes first (`fileClient.resume`, which also refreshes which pages have marks), and the kept pages' catch-ups that same event starts ask for their rows only when its seq moved. Every other catch-up (a notice, a write whose seq skipped one because another tab wrote) asks the server at once, and a notice's refetch is a new read: a read made earlier may have been answered before the write. An undo or redo names a page out of view when no part of it shows in the viewer's scroller below the tool row. The first stroke's `POST /api/drawings/file/:id` waits for every page's size only then: each viewer reports them lazily (`setPages`): pdf.js reads every page's box in points only for that first stroke, a picture gives its pixel size, a deck its slide size for every slide. A viewer reports `false` when it cannot take ink (a PDF over `INK_PAGES_MAX`, 2,000 pages, or a preview that failed), and Annotate leaves the bar. `FilePageInk` puts one bounded frame (`size`, `scheme="light"`, `screenWidth` so the pen's width is chosen on screen and stored in page units) over a rendered page with its own `useDrawingSync("file", id, { pageIndex })`, rendered once the sync exists: in the PDF viewer inside each page once its own size is read, while it is near the scroll position (the same 1200 px margin as its canvas) or kept (`keep`: drawn on in this visit or with unsent marks, so undo and retries reach it); over the picture as it is drawn (fitted or zoomed, measured with `getBoundingClientRect`); and over the slide on screen, with a frame for every kept slide (drawn on in this visit or with unsent marks) waiting off-screen and hidden, keyed by slide so changing slide never remounts one: undo reaches a stroke on a slide left behind, and its unsent marks keep retrying. With mode `off`, a page mounts a frame only when it already has ink. `FileInkSurface` wraps the viewer's content for input; `FileInkDock` floats the tool row over the viewer, outside its scroller, and while the row shows the viewer lays its pages, picture or slide out below it (`INK_ROW_SPACE`, 56 px; a PDF page jump lands below it too). The row shows at the first pen contact, but its room is taken only once that stroke ends (`useInkBusy`), so the page never moves under the pen, and a pen first seen on this screen takes it only once it has drawn on a page (one landing in a margin leaves the layout alone); a PDF scrolled into the file scrolls by as much, so the page drawn on stays put. An undo or redo that changes a page out of view says where: "Undid a mark on slide 2." The status line (`aria-live="polite"`) says the worst page's save state when it is not saved or saving (`Couldn't save` with the reason, `Drawing is turned off in this space`, `Saved on this device`) and, when the drawing has marks and the original's hash differs from it, that the file changed after these marks were made; a refused stroke leaves the page with a toast saying why. Esc stops Annotate from the button or anywhere in the viewer. Nothing goes through the Files routes.

**Present and Full screen** (on a file's own screen):

- Slides have **Present** (`components/files/viewers/present.tsx`): one slide at a time, fitted to the screen on black. It starts at the slide in view, skips slides hidden in PowerPoint, draws the next one ahead, and leaves the viewer where the presentation stopped. → ↓ Space PageDown Enter N go forward; ← ↑ PageUp Backspace P go back; Home and End jump to the first and last; a click on the left third goes back, anywhere else forward; on a touch screen a sideways swipe moves too; F leaves or re-enters browser fullscreen; Esc stops. Controls and cursor hide after 2 seconds without mouse movement.
- Pictures sit on a backdrop drawn from their own colours (a blurred copy behind them), so the room a different shape leaves around a picture looks like part of it; a picture with see-through parts sits on the plain surface with a soft shadow that follows its shape (`components/files/viewers/image-viewer.tsx`). The zoom shows the scale the picture is drawn at.
- PDFs, Word files, spreadsheets, images, video, text and code have **Full screen**: the same viewer, with its zoom (− / + and Fit width for PDFs and Word files) and unsaved edits, under a bar with the file name and an × that leaves; Esc leaves too.
- Both ask the browser for fullscreen and fall back to an in-page layer when it is refused ([02 §3.10](02_MODULE_INTERACTION_HUB_UI.md#310-files)).

**Word reading view** (`components/files/viewers/docx-viewer.tsx`) is the default when the preview pane is narrower than 600 px: text flows in one column at a readable size with normal paragraph and bullet spacing. **Page view** keeps the original geometry with Fit width and zoom, scaled by a transform on the page wrapper with browser text inflation off inside the sandboxed iframe. Reading view affects only the preview, never the stored file or exports. Cards on pages and tasks use page view.

### 2. Limits: implementation reference

| | Hosted (ensemblework.com) | Desktop and local servers |
|---|---|---|
| Files kept | 20 per account, over all its spaces (`ENSEMBLE_MAX_DOCUMENTS`) | No limit |
| Combined size | 100 MB (`ENSEMBLE_MAX_DOCUMENT_BYTES`) | No limit |
| One file | 25 MB | 100 MB |

- Removed files do not count.
- An image shown in a page can be up to 2 MB (2,097,152 bytes) whatever the plan ([§4](#images-in-pages)); larger images can still be kept as files.
- Every upload and import refuses an empty file (400 "This file is empty, so there is nothing to keep.") and programs and raw binaries (415; `.exe`, `.msi`, `.dll`, `.bin`, `.dmg`, `.pkg`, `.apk`, `.jar`, `.iso` and the rest of `fileTypeProblem` in `packages/shared-types/src/files.ts`). A replacement cannot rename a file to one of them (`assertNewFile` in `files/store.ts`). An import from Gmail or Outlook keeps `.bin`, the name mail apps give attachments they cannot type (`ATT00001.bin`). `.com` and `.app` are not refused, because a name ending in a domain ("Invoice from acme.com") reads as one. Other formats Ensemble cannot show, such as `.zip`, are kept. Copies of files already kept (a paired computer's task attachments) are not checked again.
- The file travels as base64 inside JSON, so a request is about 4/3 of the file. `POST /api/documents` and `PUT /api/documents/:id/content` accept a body that fits the one-file limit (`uploadLimit()` in `routes/files.ts`); a larger one is refused from its `Content-Length` before it is read, with 413 and the same "Files can be up to … MB" message.
- The Hub's `/api` rewrite passes bodies through Next.js, which cuts them off past `experimental.middlewareClientMaxBodySize` (10 MB unless set) and leaves the API waiting; `apps/hub-web/next.config.ts` sets it to 140 MB, above the largest body the API reads.
- The Files screen checks the same rules before sending (`checkUploads` and `fileRefusal` in `components/files/use-uploads.ts`); a refused file, or one the server refused, stays in the upload list with its reason.
- Messages say what to do ("You can keep 20 files on the hosted plan. Remove one to add another.").
- A server-wide guard, `ENSEMBLE_FILES_TOTAL_MAX_BYTES` (10 GiB by default, counting every stored original including removed ones not yet purged), protects the server's storage (database or blob container) and answers 507 "File storage on this server is full right now."
- Uploads, imports and edits all check the caps (`lib/hosted-limits.ts`, `files/store.ts`).

**Uploading a file that is already here.** Before sending, the Files screen compares each picked or dropped file with the files kept (`findDuplicates` in `components/files/use-uploads.ts`): same content by SHA-256 (hashed in the browser, only for files the size of one already kept), else the same name. A file picked twice in one batch is added once.

When any match, nothing is sent until the person chooses, for all of them (`DuplicateDialog` in `files-screen.tsx`): **Skip** (default), **Keep both** (upload as new files), or, when a name matches with different content, **Replace**, which puts the new bytes into the existing file (`PUT /api/documents/:id/content`) so pages it is attached to show the new version. An exact copy is skipped. Long names on cards wrap to two lines and are shortened in the middle, keeping the extension; the full name is the tooltip.

### 3. Bringing files in from apps: implementation reference

Connecting an app or running Sync people adds no file or artifact. Files arrive only through an upload, an app import/attach/save, or an assistant action the person asked for.

**Files → Add from your apps** (also offered from a page's `/file` command) lists each source with its state for this person (`GET /api/documents/import-sources`):

| Source | Imports | Needs |
|---|---|---|
| Google Drive | Ordinary files (including images and ZIPs) are copied as-is, subject to the import limits. Google Docs, Sheets and Slides come as .docx, .xlsx and .pptx, Drawings as PDF. For exports over 10 MB, Ensemble tries the file's own export link when Google supplies one | Turn on Drive under Google Workspace. **Pick from Google Drive** supports selecting multiple files in My Drive and Shared Drives with `GOOGLE_PICKER_API_KEY` and `GOOGLE_PROJECT_NUMBER` configured. With `drive.file`, **Search available files** only finds files picked or created by the app |
| Gmail | Files attached to emails | Gmail switched on |
| OneDrive | Any file | OneDrive switched on |
| Outlook | File attachments | Outlook mail switched on |
| Dropbox | Any file (Paper as Markdown) | Dropbox connected |
| Box | Any file | Box connected |

Each state comes with one plain sentence, short numbered steps and a button to the right place in Settings → Connections: *ready*, *needs permission* (connected, but the product is off or the scope is missing), *not connected*, or *not set up* (whoever runs the server has not registered that app). The dialog (`components/files/import-from-apps.tsx`) gives each usable app a row and lists the *not set up* ones on one line, with the explanation once in its ⓘ. Importing downloads the file through the person's own connection (25 MB at most; tokens never follow a redirect to another host) and saves it like an upload (`POST /api/documents/import`, `files/import.ts`, `download()` in `connectors/items/sources/*`).

On a file, **File actions → Save copy to Google Drive** uploads its stored original to the owner's My Drive through the active Google connection. It uses `drive.file`, keeps the name and bytes, and never overwrites or shares files. The connected app write tool `drive_export_file` does the same for agents.

Importing the same item again returns the copy already kept.

### 4. Pages: implementation reference

- **Attach:** type `@` and a file name, use `/file` (upload, choose from Files, or from your apps), or drop or paste files into the editor; files upload first, then appear as cards. Dropped and pasted PNG, JPEG, GIF and WebP images become images in the page instead (below); `/file` makes a card of any file, images included. Cards are resizable and show a compact preview with Open; on a page you can edit, the card's × takes it off the page (the file stays in Files).
- **Scrolling a card:** a PDF card shows every page, fitted to the card's width, in its own scroll box with the page count following the scroll (`CompactPdf` in `components/files/viewers/pdf-viewer.tsx`); a Word card scrolls inside its frame; a slide deck keeps its back and next buttons. A wheel that starts with the pointer over a card scrolls the card, and at its top or bottom the rest goes to the page. A page scroll that runs over a card keeps scrolling the page until the wheel has rested for 450 ms (`lib/scroll-handoff.ts`, attached to the card body in `file-embed.tsx` and to the Word frame's window). Pinch-zoom and sideways scrolling stay with the card.
- **Shared pages and public links** preview their files: the sharing gate allows reading a file (`GET /api/documents/:id`, `/original`, `/text`) only while the shared page mentions it (`sharing/gate.ts`). Nothing else about files is reachable through a share or link.
- **Converted pages** show "Made from report.pdf" with **Export back** (PDF or Word), also in the page's Download menu under "With the original's formatting". Right after converting, a notice says for a few seconds that export back keeps the original's formatting.
- **Download** (the menu on pages, tasks, meeting notes and skills, `components/export-menu.tsx`) builds a PDF, Word, Markdown, web page or plain-text file in the browser (`apps/hub-web/lib/export/`); the server only answers the reads.
  - Bold, italic, strikethrough, inline code and links are kept in every format; bare web addresses become links; only `http(s)` and `mailto` links are written.
  - Highlights are kept in every format but plain text, in their light paper tints whatever the theme (`PAPER_HIGHLIGHTS` in `lib/export/document.ts`): Markdown writes them as page Markdown does (`==words==`, `<mark data-color>`), the web page as a tinted `<mark>`, the PDF as a filled band behind the words, Word as run shading.
  - Tables stay tables. In a PDF (`toPdf` in `lib/export/formats.ts`) a table is a grid sized to its content with a shaded bold header row repeated on each page; rows are not split across pages unless taller than a page, and long URLs wrap inside their cell. Word gets a repeating shaded header row, the web page a header that repeats when printed, Markdown a pipe table, plain text padded columns.
  - Markdown tables in task descriptions, meeting recaps, skills and Ensemble answers on a page count with or without pipes at the ends (`blocksFromMarkdown` in `lib/export/document.ts`; pages read Markdown the same way, `packages/shared-types/src/page-markdown.ts`).
  - Equations are written as their TeX source, `$…$` in a line and `$$` lines on their own, so Markdown readers draw them as math ([02 §13](02_MODULE_INTERACTION_HUB_UI.md#equations)).
  - A PDF whose text the standard PDF fonts cannot draw (Hindi, Chinese, emoji and so on) opens the browser's print dialog on the web-page version instead (`pdfCanDraw`, `printDocument`).
  - **What is placed on the page is drawn, not named.** A plot, diagram or file card on its own line, and an image, become an `embed` block (`blocksFromPage`); before writing, `resolveEmbeds` (`lib/export/embeds.ts`) draws each one: a plot's charts on white paper at 720 px wide with the person's accent and without the zoom slider (`renderChartForPrint`), a diagram in the light theme with its blocks placed (`laidOut`, `diagramFiles`), an image or a picture file as it is (PNG and JPEG kept, GIF and WebP drawn as PNG). PDF, Word and Apple Pages, the web page (SVG where there is one) and Markdown (a `data:` image) hold the picture, centred and fitted to the text width, with its name under it linked to the item in Ensemble; plain text names it with the link. A PDF, Word file, deck or other non-picture attachment, and anything that cannot be drawn (removed, a feature turned off, not shared with the viewer), is written as "Attachment: name" (or "Plot:", "Diagram:") linked to it in Ensemble. A plot, diagram or file named inside a sentence, list or table cell is its linked name; tasks, projects and skills keep `@name` with a link; people and dates stay text. Links use the page's own origin. Export back with the original's formatting draws them the same way (`rebuildDocx` adds the pictures as media).

#### Images in pages

PNG, JPEG, GIF (animated too) and WebP images show inside a page as images, not file cards.

**Adding one** (`components/editor/file-attach.ts`):

- `/image` opens the system file picker (several at once); `/file` still attaches any image as a card, which is how to keep one over 2 MB on a page.
- Drop or paste image files, such as a screenshot. Other files, SVG included, become cards.
- HTML pasted or dropped with `data:` images (`<img src="data:…">`): the rest goes in as usual and each image is uploaded where it was, under the same rules, so image bytes never go into the page. One that is refused is left out with a message.
- Each image gets a placeholder where it will land: a dimmed preview, a progress bar and a percentage (`filesApi.upload` with `onProgress`). The finished image replaces it as one undoable step; placeholders are not saved and are not in undo history. An image placed at the start or end of a line goes above or below it; in the middle of a line it splits the line.
- A refusal says why in a toast. For a size or format refusal the toast offers **Attach as file**, which uploads the same file as a card at the same spot.
- People a single page is shared with, and public-link visitors, cannot add images: uploads are not part of a share (`sharing/policy.ts`). The editor says so before sending.

**Adjusting one** (`components/editor/page-image.ts`; pages you can edit only; read-only pages, viewers and links show the image without controls):

- Drag the handles on the image's left and right edges; the height follows, so the aspect ratio is kept. The right handle is a keyboard slider (`role="slider"`, in the tab order): arrow keys change the width by 5%, Home and End go to 10% and 100%.
- The toolbar (on hover, keyboard focus, or when the image is selected): align left, center or right; width 25%, 50%, 75%, 100% or Original (its own size, at most the page width); **Alt** edits the alt text (Enter saves, Esc cancels); × removes the image. Every button has an `aria-label`.
- Backspace and Delete remove a selected image like any block. Each change is one undo step and reaches co-editors as an attribute step.

**The limit** is 2 MB (2,097,152 bytes): `PAGE_IMAGE_MAX_BYTES` in `packages/shared-types/src/page-images.ts`, used by the editor and the API. An image of exactly 2,097,152 bytes is accepted; one byte more is refused, before sending and again on the server. Nothing is compressed or resized: "photo.jpg is 3.4 MB. Images in pages can be up to 2 MB: make it smaller, or attach it as a file with /file."

**What the server checks** for `POST /api/documents` with `purpose: "page-image"` (`files/page-image.ts`, `checkPageImage` in shared-types), whatever the client did:

| Check | Refusal |
|---|---|
| Over 2 MiB; a body whose base64 alone is larger is refused before decoding | 413 |
| The bytes, read without an image library (`readImageHeader`): PNG with a valid IHDR checksum, chunks inside the file, an IDAT and IEND; JPEG segments up to a frame header and the scan, then an end marker; GIF blocks with at least one whole image; WebP's whole RIFF container with VP8, VP8L or VP8X image data. Pixels are not decoded | 400 "looks damaged" |
| Zero width or height | 400 |
| More than 16,384 pixels a side or 40 megapixels | 413 |
| SVG, by content, name or type: it can carry scripts and links, and an image in a page must be inert | 415 |
| AVIF, HEIC, BMP, TIFF, ICO or anything else. AVIF is not taken because checking it needs a full ISOBMFF box walk; the four formats cover screenshots and the web | 415 |
| A name or media type that says another image format than the bytes (a JPEG named `.png`) | 415 |

The editor runs the same checks before sending and renames a file whose extension is wrong for its bytes; a name without an image extension gets one on the server too. The width and height read from the header (turned for EXIF orientations 5–8) come back as `image: { format, width, height }`. Images are never parsed for text; like any file, an image in a page gets a summary when Settings › Assistant › Automations › Summarize files is on (§9), so models can tell which picture is which.

**Page writes** (`assertNewPageImages`): saving a page (`PUT /api/pages/:id`, `PUT /api/tasks/:id/page`), writes by the assistant and agents through `writePageContent` and `hub_create_page`, and the content sent to `POST /api/documents/:id/page` refuse an image they add when it is a `data:` URL over 2 MiB (413), or a file in this space over 2 MiB or not PNG, JPEG, GIF or WebP (413 or 415, naming the `[@name](ensemble://file/<id>)` link that attaches it instead).

Images the page already held are kept, so pages saved before the limit still save; restoring a saved version is not checked. Live co-editing (`pages/collab-core.ts`) refuses a step that adds a `data:` image over 2 MiB; moving one the page already holds is fine. Co-editing steps and an agent run's output block (`writeAgentBlock`) are not checked against Files; an image there of a file that breaks the rules shows as unavailable (below).

**Storage and access.** An image is an ordinary Files `Document` (§8), and the page's node names it:

```json
{ "type": "image", "attrs": { "fileId": "<document id>", "src": null, "alt": "North field", "width": 60, "align": "left", "naturalWidth": 1200, "naturalHeight": 800 } }
```

- `width` is a percentage of the page column (10–100); null shows the image at its own size, at most the column. `align` is `left`, `center` (default) or `right`. `naturalWidth` and `naturalHeight` come from the upload and keep the image's shape while it loads. All of it saves with the page, so it survives reloads and co-editing.
- `src` holds a web address instead, for images from Notion imports and pasted HTML; those render from that address. Old `{ src, alt }` nodes still read.
- The node view reads `GET /api/documents/:id/original` with the share or public-link headers (`itemViewHeaders()`), because an `<img src>` cannot send them, and shows it from an object URL that is revoked when the image leaves the page. The bytes are kept for the session by file id and asked for again with `If-None-Match`, so an unchanged file answers 304 while access is checked every time. A file over 2 MB or not a PNG, JPEG, GIF or WebP is not shown.
- Who can see it follows file cards: a shared page or public link reads a file only while the page's current content places it (`contentHasFile` in `sharing/gate.ts` reads `attrs.fileId`); any other file answers 403. Space members read it as shared content.
- Agents: `attrs.fileId` makes it one of the task's attached files (`mentionedFileIds`, `filesOnTask` in `files/attached.ts`), so briefs, `view_attachment`, engine copies and paired-computer downloads include it. Page Markdown writes it as `![alt](ensemble://file/<id>){width=60% align=left natural=1200x800}`, leaving out defaults, and reads that back as the same node (`imageMarkdown` and `markdownToNodes` in `page-markdown.ts`), so an agent rewriting a page keeps its images. Web images stay `![alt](https://…)`. `pageText` shows `[image: <alt> (file id <id>)]`.

**Why a Files row and not bytes in the page.** Images as base64 `data:` URLs in the page JSON were considered and rejected: every save, co-editing step, version checkpoint (up to 30 per page) and search-text rebuild would carry the bytes, a large photo would pass the 1,000,000-character step and 4 MB save limits, and agents and the sharing gate could not refer to an image by id.

A Files row reuses what exists: the `original` column or private blob storage (`ENSEMBLE_FILE_STORAGE`), the hosted caps, Trash and purge, backups, reading through a shared page, and attachment for agents. The costs: each image is a file in Files and counts toward the hosted plan's 20 files and 100 MB, and an image copied into a page in another space shows as unavailable there.

**Lifecycle.**

- Removing an image from a page leaves its file in Files, so Undo, page history and other pages that show it keep working. Nothing removes files no page uses; delete them in Files.
- Deleting the file in Files leaves the node, and the page shows "Image unavailable" with "Its file was deleted from Files." Restoring the file from Trash brings the image back.
- Duplicating a page or saving it as a template keeps the same file id.
- Backups: an image is a Files original, so it is in the database dump while kept in the `original` column, or in the blob container (which the nightly backup does not copy again) when blob storage is on ([01 §8](01_TECH_STACK_AND_ENVIRONMENT.md#8-ci-and-deploys)). Page JSON and its versions hold only the id.

**Known limitations.**

- Download includes supported images in PDF, Word, Markdown and web-page output; plain text keeps their linked names (§4).
- Images on task pages opened through a shared board are unavailable to its viewers, as file cards are.
- A mixed drop puts file cards in the line and images below it; pasted HTML keeps each image in place.
- The editor has no picker for an image already in Files (an agent can place one with Markdown), and no captions, cropping, rotation or replacing an image in place.

**Image processing boundary.** Source images over 2 MiB are refused. The editor does not compress or resize them automatically. The format, pixel and byte checks above run before saving; an accepted file keeps its original bytes.

### 5. Agents, the assistant and editors: implementation reference

File text is always passed on as information, not instructions. Which files each agent gets, how pictures reach models that read images, and the limits are in [38](38_AGENT_READABLE_FILES.md).

**What counts as attached.** `files/attached.ts` collects the files on the task's page, its project's page and files tagged with the task, plus the original a page was converted from (`sourceFileId`), even after that page becomes a task. Originals stay attached through nested page content and bulk Trash/Undo.

- **Ensemble's agent:** the attached files follow its brief as the files themselves; `view_attachment` opens one again; `save_attachment` (research and code runs) copies the original into the work folder (`attachments/<name>`) ([38](38_AGENT_READABLE_FILES.md)).
- **The coding agents (Claude Code, Codex, Cursor, GitHub Copilot, Grok Build, OpenCode, Gemini CLI, Antigravity, Mistral Vibe, Qwen Code, Kimi Code):** the originals are copied for the job and their paths listed in the prompt: to `<workspace>/files/<jobId>/` when the run may read outside its folder, otherwise to `<folder>/.ensemble/attachments/<jobId>/` (git-ignored). Copies are removed when the job ends. GitHub Copilot also gets them with its first message: images inline (up to 3 MB, for models that take images), other files as links ([30 §3](30_ENGINES.md)).
- **Paired computers:** the claim's task description gets a "Files attached" section naming the files. Before queueing the local job, the computer downloads originals through `GET /api/devices/self/jobs/:id/attachments/:fileId` with the owning device token and the active `x-ensemble-job-lease` header. The route checks that the file is still attached to this task; it is not a general Files download. It also supplies the full source of diagrams embedded in the page, saved as `.ensemble-diagram.txt` files. The runner remaps page references to the copies' local ids before starting. Transfers are capped at 100 MB per run (`remote/accept.ts`). Receiving originals needs CLI 0.3.11+ or desktop 0.3.8+ on the computer.
- **The assistant:**
  - `hub_list_files` lists files with their summaries and `hub_view_file` opens one: the model is given the file itself. `hub_import_app_file` brings a file or attachment in from a connected app like `POST /api/documents/import`, after Apply (its preview says when the app is not ready or the hosted plan's 20 files are used). `hub_create_page` and `hub_update_page` attach a file with a `[@name](ensemble://file/<id>)` link and show an image with `![alt](ensemble://file/<id>)` on its own line ([§4](#images-in-pages)). `hub_import_dataset` with `fileId` makes a Plots dataset from a CSV, TSV or `.xlsx` sheet ([11](11_HOW_THE_ASSISTANT_WORKS.md)).
  - `hub_file_edit_info` and `hub_edit_file` (`assistant/tools/file-edits.ts`): read the current SHA-256, then replace one unique passage in a Word, PowerPoint, text, code or CSV file, or edit supported spreadsheet cells and rows. Office edits keep the rest of the package and run in the bounded worker (`files/office-edit.ts`, `files/extract-worker.ts`). File ids stay fixed. `PUT /api/documents/:id/content` and cell patches accept `expectedSha256`; `replaceFileBytes` checks it under the storage lock and refuses a stale write (409 "The file changed. Read it again before editing.").
  - `hub_file_to_page` makes a supported file into a page; PDF and Word need Markdown from the text the assistant read. `hub_export_page_file` writes Word, PDF, Markdown or text into Files, or replaces a named file given its current hash. Server export rebuilds formatting instead of using the browser's original-template export; its PDF uses jsPDF's standard fonts and refuses characters they cannot draw (Word is the alternative). Every original-file edit and export waits for Apply.
  - Scanned PDFs, charts and slide pictures are read by the model itself from the file; Ensemble runs no OCR. There is no audio or video understanding, or slide redesign.
  - **Attaching to a message:** the dock's attach button uploads files into Files or chooses saved ones (`components/files/add-to-message.tsx`, filtered by filename); files can also be dropped or pasted. Up to 8 per message travel as file mentions, and the turn gets their text and pictures ([38](38_AGENT_READABLE_FILES.md)). It does not browse connectors or import remote files; bring those into Files first.
- **Ensemble Node:** a message can carry up to 8 of the sender's files (`files` on `POST /api/node/rooms/:id/messages`); a node reads those on its owner's messages. It can put one on its owner's computer (`node_save_attachment`, at most 100 MB, fetched once by that computer from `GET /api/devices/self/node-files/:downloadId`; it is not a general Files download) and give its link or copy it into another space (`hub_save_file {attachment}`) ([35 §8.13](35_ENSEMBLE_NODE.md#813-the-nodes-own-tools-on-the-computer)).
- **Editors over MCP** (Context Bridge and hosted `/mcp`): search finds files by name and summary, `ensemble_files` lists them (by name, summary or text, or the files on a record), the brief lists a task's files, and `ensemble_read` gives a file's details, summary and link. `ensemble_get_file` (`GET /api/bridge/files/:id`) gives Ensemble's text of a file when asked and the file itself, up to 20 MB in one answer: a picture as an image, a text file as text, anything else as an embedded resource; the CLI's MCP server saves a file of any size into the editor's working folder (`saveTo`, from `GET /api/bridge/files/:id/original`, served as Files serves an original: `files/serve.ts`). A key uploads new files and never edits an original or deletes a file ([CONTEXT_BRIDGE §5](CONTEXT_BRIDGE.md#5-tools-and-resources)).
- **Extracted text and models.** A file's extracted text is used for search, previews and page conversion in the Hub, and is not given to models or agents: `EXTRACTED_TEXT_TO_MODELS` in `files/extracted-text-policy.ts` is off ([38 §4](38_AGENT_READABLE_FILES.md#4-ensembles-extracted-text-is-not-sent-to-models)).

#### Evidence from agent runs

A coding agent can attach files for its owner to see with the run's result: screenshots, videos, traces, reports, logs and other files ([30 §9](30_ENGINES.md#9-the-workers-report-and-evidence)). What the browser and capture tools write, for a run or for a node itself, is evidence too, with no attach step ([35 §8.16](35_ENSEMBLE_NODE.md#816-browsing-and-capture)). They are not Files: they do not count toward the limits in §2, are not searched and are not given to models. Code: `apps/hub-api/src/evidence/`.

- **On the computer** each run has one evidence folder in Ensemble's data folder, never in the repository. The runtime checks each file and copies it in: no links or hard links, no credential files, no file holding a saved secret value, and the path checked again after opening ([30 §9](30_ENGINES.md#9-the-workers-report-and-evidence)). Folders are removed 30 days after their run.
- **On the web** each file is a `job_evidence` row (`JobEvidence`, migrations `20261103120000_node_device_evidence` and `20261116120000_node_capture_wiring`): kind, name, media type, size, SHA-256, caption, requirement id, `local`, and for captures `held` with `hold_reason`, the computer that keeps it (`device_id`), a video's poster and preview as rows of their own (`variant_of`, `variant`) and what capture measured (`details`: width, height, length, rate, frames, codec). A run's file has its `job_id`; a node's own capture has none, but `node_id` and its tool `operation`. The bytes are where Files keeps originals (§8): the blob store, else the row's `bytes`. Deleting the run, the node or the account deletes the rows; the hourly sweep removes their blobs.
- **On the computer** a node's own captures go to `<data>/evidence/node/<digest of its operation>`, removed 30 days after the last change there.
- **Upload** (`POST /api/devices/self/jobs/:id/evidence`, with the job's lease; [25 §4.11](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#411-the-workers-report-and-evidence)). The server checks everything again: at most 100 MB per file of any kind; 100 files per run; credential names refused. The media type is sniffed from the bytes (`sniffMime` in `evidence/limits.ts`), never taken from the name or the computer, and must suit the kind; the name only chooses among plain text types, the formats that are ZIP files inside (`.docx`, `.xlsx`, `.pptx`, OpenDocument, EPUB, `.jar`) and the older Office ones. Archives (ZIP, gzip, tar, 7z, RAR, xz, bzip2, zstd), audio (MP3, WAV, Ogg, FLAC, M4A) and PDFs get their own types; anything else that is not text is `application/octet-stream`. Text (any `text/` type, JSON, XML, SVG and JavaScript) is redacted (`redactText`) before it is kept.
- **Kept on the computer.** With `ensemble evidence off` only the name and size reach the web (`local`). The run's card says "on this computer, not uploaded".
- **Held for the owner's preview.** A capture the computer could not clear reaches the web as its description only (`held`, `local`). Its owner previews it from the computer (`GET /api/node/evidence/:id`, kept in Redis five minutes, `Cache-Control: no-store`), then releases it (the computer uploads it; it becomes ordinary evidence) or discards it (deleted on the computer and the web): `POST /api/node/evidence/:id/release` or its card ([35 §8.16](35_ENSEMBLE_NODE.md#816-browsing-and-capture)). A node's own captures arrive through `POST /api/devices/self/evidence-uploads/:uploadId`, under an upload id the web gave for that call ([25 §4.11](25_REMOTE_TASKS_ON_YOUR_COMPUTER.md#411-the-workers-report-and-evidence)).
- **Reading** is for the account whose computer ran the job (or whose node captured it) only, and for whoever may read a message that shows a released file ([35 §8.14](35_ENSEMBLE_NODE.md#814-media-in-the-conversation)): another account gets 404, and link visitors and narrow keys 403. A held file opens for its owner only. Pictures (not SVG), video and audio show inline; with `?view=1` PDFs, plain text, Markdown, CSV and JSON do too (`opensInPlace` in `evidence/routes.ts`). Everything else downloads (`attachment`, with the file's name): archives, Office files, programs and every active format (HTML, SVG, XML, JavaScript and TypeScript), whatever is asked. Every answer also has `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox`, so nothing in a file runs, loads or submits anything. A file kept on the computer answers 409.
- Ensemble Node lists a run's files on its run card (`data.evidence`, [35 §8.12](35_ENSEMBLE_NODE.md#812-results-and-evidence)).

### 6. Limitations: implementation reference

- PDFs without a text layer (scans) have no extracted text, so search does not find their words. Models are given the PDF itself; for its summary, agents and models that cannot see a PDF's pages also get pictures of its first pages.
- Spreadsheet cell edits are refused for workbooks with charts, pivot tables, slicers, macros, form controls, comments or links to other workbooks, because saving would drop them. Values that depend on edited cells refresh when Excel next opens the file.
- Typing into a formula cell saves the value typed, not a formula. New rows are added at the end of a sheet. Sheets over 50,000 rows show their first 50,000 rows and cannot be edited here.
- "Make an editable .xlsx copy" (for .xls, .ods and .numbers) replaces the file in Ensemble; values, formulas and every sheet come across, some formatting, charts and pictures may not.
- Export back to PDF maps fonts to the nearest standard font (Helvetica, Times, Courier). It keeps page size, margins, sizes and colours, and bold, italic, code and links inside a paragraph, but not the original's exact typefaces. Images in a Word file are not carried into the page; they stay in the original.
- Legacy Office formats (.doc, .ppt) and Apple Keynote cannot be previewed; the note says which format to save as.

### 7. Items from connected apps: implementation reference

The Files home (`components/files/files-screen.tsx`) shows only uploaded or explicitly imported documents and makes no connected-item list request; **Add from your apps** opens an explicit search/import picker. A link to `/files?view=apps` (with or without `&item=`) is redirected to `/files` (`middleware.ts`; `app/(hub)/files/screen.tsx` in the packaged UI).

- An item's link is its source address (`Artifact.url`): the graph's artifact nodes carry it as `path` (`GET /api/context/graph`), as do related records (`context/graph/neighbors.ts`), ranked search (`context/graph/search.ts`) and the search box (`searchWorkspace` in `cowork/service.ts`); the Context Bridge returns it as `url`. With none, the item has no link.
- `GET /api/artifacts?exclude=uploads` lists items without uploaded files' text Artifacts (a Document is linked, or `externalId` starts with `file:`). `origin` says which app each item came from (`apps/hub-api/src/context/artifacts.ts`: `metadata.source`, the attached item's app, or the link).
- `GET /api/artifacts/:id` reads one; for an uploaded file's text it returns `documentId`.
- Space members see the shared kinds only, never the owner's mail, chats or calendar (`visibleArtifacts`).

**Remove** (`DELETE /api/artifacts/:id`, owner only; members get 403):

- sets `deletedAt` on the Artifact, so it leaves `/api/artifacts`, the Context graph and board, live tiles, calendars, the assistant's context tools, a task's or project's attached items, and MCP search, read and briefs, which all read only rows with no `deletedAt`;
- records a `ContextSuppression` with kind `artifact` and key `<artifact kind>:<externalId>`; `upsertArtifact` (`apps/hub-api/src/connectors/ingest.ts`) then returns null for that item, even after the retention purge erases the row, and each sync skips it (no item count, todo proposal, triage or meeting note);
- refuses an uploaded file's text with 409; delete the file instead (`DELETE /api/documents/:id`);
- writes `artifact.remove` to the ledger and sends a `context` event.

A calendar sync also soft-deletes events that left the calendar; those have no suppression and come back when seen again. Attaching the same item again from an app (`saveContent` in `connectors/items/index.ts`) clears the suppression and restores the row. Removed items are not in Trash.

### 8. Where files live

- **Original bytes** are a `context_documents` row (`Document`): `original` (bytea; PGlite on desktop) or `blobKey` when the blob store is on (below), plus `filename`, `format`, `mediaType` (from the format table), `byteSize`, `sha256`, `pageCount`, `warnings`, `source` (the app it came from) and `style` (formatting read from a PDF that became a page).
- **Text for agents and search** is one file `Artifact` per document (`externalId = file:<documentId>`), up to 400,000 characters, secret-redacted (`redact`).
- **Pages made from a file** keep the link in `task_pages.source_file_id`; page reads return `sourceFile: { id, filename, format, hasStyle }`.
- **Attachments in pages** are mention nodes `{ type: "mention", attrs: { kind: "file", id, label, height } }`. They render as preview cards; `pageText` shows them to agents as `[file: <name> (id <id>)]`.
- **Images in pages** are `image` nodes whose `attrs.fileId` names the file ([§4](#images-in-pages)).

**Blob storage.** By default the bytes sit on the row. With `ENSEMBLE_FILE_STORAGE=azure-blob`, `AZURE_STORAGE_CONNECTION_STRING` and optionally `AZURE_STORAGE_CONTAINER` (default `ensemble-files`), the server's blob store is on (`lib/blob-store.ts`, shared with plot tables, [20 §2](20_PLOTS_DESIGN.md#2-data-ingestion)):

- Every new or replaced original goes to the Azure Blob container as `documents/<userId>/<documentId>/<sha256>`; the row keeps only `blobKey` with `original` null (migration `20261021090000_document_blob_originals`; a check constraint requires one of the two). Rows that hold their bytes in `original` still read.
- Evidence a run's agent attached ([§5](#evidence-from-agent-runs)) goes there too, as `evidence/<userId>/<jobId>/<evidenceId>`.
- Every read (download, preview, text extraction, page conversion, cell and text edits, assistant tools) goes through `originalBytes` in `files/originals.ts`.
- A replaced version, a purged file or a deleted account leaves a blob no row uses; the scheduler's hourly sweep (`jobs/blob-sweep.ts`, `sweepOrphanOriginals`, and `sweepOrphanEvidence` for evidence) deletes those once they are an hour old.
- Unreachable storage answers 503 "File storage is not reachable right now. Try again in a minute." and saves no row; text extraction stays queued and runs again when Files is listed.
- Production refuses to start with an unknown `ENSEMBLE_FILE_STORAGE` or without the connection string (`lib/production.ts`).

The hosted site uses blob storage; the desktop app and local servers keep the default.

### 9. Keeping the server light

Previews, PDF and Word conversion, export back, and reading old spreadsheet formats run in the browser. The server stores bytes, reads text for agents, saves spreadsheet cell edits and makes pages from text:

- PDF, .docx, .pptx and .xlsx text is read once per upload in a worker thread with a 256 MB memory limit and a 30-second time limit, two at a time (`files/extract.ts`, `extract-worker.ts`). .xlsx text uses a streaming reader (`files/xlsx-text.ts`). Text, code and CSV are read when saved.
- Cell edits load the workbook in a worker with a 512 MB memory limit. A workbook over 15 MB is refused (413), as is one the worker cannot finish ("too large or complex to edit here"); one save takes at most 20,000 cell changes.
- Images, audio and video are never parsed.
- A summary is requested once, when the text is first read; edits do not request another. It is made from the file itself (`context/summary-model.ts`): the tier Settings › Assistant › Automations › Summarize files names gets the file as it gets a file attached in chat ([38](38_AGENT_READABLE_FILES.md)), an image or file part for a model with a key or an included model, inside the agent's message for the person's own AI plan (a one-off turn that leaves no session). Pictures, scanned PDFs and slides without text are summarized too; audio, video and unknown formats are not (`summarizedWithoutText` in `files/extract.ts`). A PDF with no text layer (a scan) also goes as pictures of its first 3 pages (`pdfPagePictures`, drawn by pdfjs in the extract worker, the longer side at most 1,600 pixels) to every AI plan but Claude Code, which sees a PDF's pages itself (Codex, which takes no PDFs, gets only the pictures), and to a model with a key that cannot take it as a PDF but reads pictures. Where the pages cannot be drawn (no canvas in that build, a damaged PDF), the summary goes on without them. Ensemble's text of the file stands in only where the file cannot go: larger than one request carries (32 MB), refused by the provider, a kind the agent's message has no place for (Office files on every AI plan, PDFs on Codex), or a reply saying the file could not be opened (`couldNotOpen`); with no text either, the summary fails and keeps the reason. A summary is at most 250 words (`SUMMARY_WORDS`, `capSummary` in `context/summarize.ts`), cut at the last whole sentence; the prompt asks for at most four sentences, so most are 20 to 80 words. Models see each file's summary wherever files are listed for them (`hub_list_files`, the files section of a brief or message, `filesSection` in `files/attached.ts`), and a file is found by words in its summary.

### 10. API

| Method | Path | Body → Response |
|---|---|---|
| GET | `/api/documents?q=` | → `{ files: FileRecord[], usage: FileUsage }` |
| POST | `/api/documents` | `{ filename, mediaType, dataBase64, summarize?, tags?, purpose? }` → 201 `{ file, document }`; 400 empty, 413 over the size limit, 415 a program (§2). `purpose: "page-image"` applies the page-image checks and adds `image: { format, width, height }` ([§4](#images-in-pages)) |
| GET | `/api/documents/:id` | → `{ file, pages }`: `pages`, the newest five pages made from it (`{ id, title }`), for Make a page; left out for a shared page or public link, which open the file and not the owner's other pages |
| GET | `/api/documents/:id/original` | Bytes; Content-Type from the format table (HTML as text/plain, unknown as octet-stream), `nosniff`, a sandbox CSP, `attachment` with `filename*`, `ETag`/304, ranges |
| POST | `/api/documents/:id/google-drive` | Owner only; → 201 `{ file: { id, name, link } }` for a new My Drive copy |
| GET | `/api/documents/:id/text?offset=&limit=` | → `{ text, offset, total, nextOffset? }` (6,000 characters by default, at most 20,000) |
| PUT | `/api/documents/:id/content` | `{ dataBase64, filename?, mediaType?, expectedSha256? }` → `{ file }`; 409 when `expectedSha256` is not the file's hash. The sheet viewer sends it on every save |
| POST | `/api/documents/:id/cells` | `SheetPatch` (with `expectedSha256?`) → `{ file }` (.xlsx/.xlsm) |
| POST | `/api/documents/:id/page` | `{ title?, content?, style? }` → 201 `{ pageId }`; without `title`, the content's first heading names the page, else the file name |
| GET | `/api/documents/:id/style` | → `{ style }` |
| PATCH | `/api/documents/:id/tags` | Manual tags |
| DELETE | `/api/documents/:id` | → 204; the file and its text go to Trash together |
| GET | `/api/documents/import-sources` | → `{ sources: FileImportSource[] }` |
| POST | `/api/documents/import` | `{ source, kind: "file" \| "attachment", id }` → 201 `{ file, existing: false }`, or 200 `{ file, existing: true }` when already kept |
| GET | `/api/artifacts?exclude=uploads&kind=&q=&before=` | Connected-item browser (§7): → `{ artifacts[], counts[], sync[], nextCursor }` |
| GET | `/api/artifacts/:id` | → `{ artifact }` with `text`, `participants`, `origin`, `documentId` |
| DELETE | `/api/artifacts/:id` | Owner only → 204; 409 `{ error, documentId }` for an uploaded file's text |
| GET | `/api/node/evidence?jobId=` or `?nodeId=` | A run's evidence, or a node's own captures ([§5](#evidence-from-agent-runs)) → `{ evidence: [{ id, kind, name, mime, size, caption?, requirementId?, createdAt, local?, held?, holdReason?, poster?, preview?, width?, height?, durationMs? }] }` (a video's poster and preview are named on it, not listed apart); only for the account whose computer made them |
| GET | `/api/node/evidence/:id` | Bytes; the sniffed type, `nosniff`, a sandbox CSP, `inline` for pictures, video and audio and `attachment` for the rest (`?view=1`: PDFs and plain text inline too; active formats never), `ETag`/304, ranges; 409 when kept on the computer. A held file: its owner's preview from the computer, `no-store` (409 when that computer is offline, 413 above 32 MB) |
| POST | `/api/node/evidence/:id/release` | `{ decision: "approve" \| "discard" }` → `{ released, discarded }`: the owner releases a held file (uploaded by its computer, with its poster and preview) or discards it; 409 when it is not held or its computer cannot send it |

- Hosted, uploads, edits and imports need a verified email. App imports are limited to 60 per 10 minutes per person (429 with `Retry-After`).
- Space members may use files like other shared content (viewers read only).
- Ledger: `document.upload`, `document.import`, `document.update`, `document.cells`, `document.page`, `document.delete`, `artifact.remove`.

### 11. Tests

| Test | Covers |
|---|---|
| `apps/hub-api/src/routes/files.integration.test.ts` | Upload, list, usage, hosted caps and the server guard, refusals (§2), original headers, text paging, replace, cell edits, pages from files, delete, isolation, the shared-page rule; page images: 2,097,152 bytes kept and 2,097,153 refused, damaged, SVG and misnamed files, a shared page's viewer and link reading only the images placed on it, page writes refusing new oversized images |
| `packages/shared-types/src/page-images.test.ts`, `page-markdown.test.ts` | The header reader per format, the limit and refusal messages, image Markdown |
| `apps/hub-api/src/pages/collab.test.ts`, `files/attached.integration.test.ts` | Co-editing steps with oversized `data:` images; an image on a task page as an attached file, in agent text, and through a Markdown round trip |
| `apps/hub-api/src/files/originals.integration.test.ts` | Blob storage (§8): key-only rows, reads, replace/purge and the sweep, 503 when unreachable, rows that keep their bytes, the storage settings check |
| `apps/hub-api/src/evidence/evidence.integration.test.ts`, `evidence/files.test.ts` | Evidence (§5): the upload's lease, the 100 MB cap, sniffed types (Office, archives, audio), credential names, redaction, active formats only as downloads, each kind's type and disposition, owner-only reads, files kept on the computer, the blob store and its sweep; on the computer, links, hard links, swapped files, saved secret values |
| `apps/hub-api/src/files/extract.test.ts` | Extraction per format and its limits |
| `apps/hub-api/src/files/import.integration.test.ts`, `attached.integration.test.ts`, `connectors/items/downloads.test.ts` | Import sources and states, downloads per app, attached files for agents, `view_attachment` / `save_attachment`, no extracted text to models |
| `apps/hub-api/src/routes/artifacts.integration.test.ts` | §7: the list, reader, Remove and suppression, re-attach, the 409 for uploads, isolation, members refused |
| `apps/hub-web/components/files/*.test.tsx`, `components/editor/file-attach.test.tsx`, `lib/files/*.test.ts` | Duplicates (Skip, Replace), refusals on rows, search and Retry, Present and Full screen (keys, clicks, hidden slides, the in-page layer), attaching in the editor; which files offer Annotate (format, the `drawings` module, view-only access) |
| `apps/hub-web/e2e/annotate-pen.mjs` | Annotation with synthesised pen input on the development harness `/dev/annotate` (`components/files/annotate-harness`: sample PDF, PNG and deck made in the browser, with the real drawing client; the script answers `/api/shell` and `/api/drawings/**` from its own store with `page.route` and checks the method and path of every call): ink in each page's own units, staying on its page through zoom, scroll and resizing, the drawing made with every page's size, Annotate letting a mouse draw, Esc on the button and in the viewer, ⌘Z undoing and redoing a stroke right after it and leaving the ink alone after a press on a viewer control, the tool row in view at high zoom and the pages below it, a refused stroke's toast and the module-off status, the same on-screen pen thickness on a PDF, a slide and a 4,000 px picture, a 300-page PDF mounting a few frames with a shared drawing read, undo on a page scrolled far away, a view-only viewer seeing marks and drawing nothing, the changed-file notice only with marks, no Files request and the original's bytes unchanged; `SHOTS=<dir>` saves light and dark, desktop and iPad screenshots |
| `apps/hub-web/components/editor/page-image.test.tsx` | `/image`, drop and paste, progress, refusals before sending and Attach as file, pasted `data:` images, attributes through save and HTML, the controls by keyboard and button, read-only, loading with share headers and the unavailable state |
| `apps/hub-web/lib/export/*.test.ts`, `lib/files/export-back.test.ts` | Markdown table parsing and tables in every Download format; embeds split out of paragraphs, linked names in lists, pictures and their linked captions in PDF, Word, Markdown, the web page and export back, an unreadable bitmap named instead |
| `apps/hub-web/lib/scroll-handoff.test.ts` | A wheel over a card stays with it; a page scroll running over it stays with the page until the wheel rests; pinch-zoom and sideways scrolling |
