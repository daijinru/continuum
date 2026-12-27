# Continuum

**English** | [简体中文](README.zh-CN.md)

Continuum is a local workspace for giving assignments, checking progress, and receiving results in one conversation. Each assignment keeps its own instructions and schedule. Ask for updates in main chat, then open an assignment when you need the details. [How a message becomes an assignment](docs/architecture.md#main-chat-and-assignments)

## Install on an Apple silicon Mac

1. Open the [latest release](https://github.com/daijinru/continuum/releases/latest) and download the ZIP ending in `-macOS-arm64.zip` under **Assets**. Unzip it, drag `Continuum.app` to **Applications**, and open it. The app includes Node.js and starts with an empty workspace. The build uses an ad hoc signature and macOS may block the first launch because Apple has not notarized it.
2. You can open Continuum and read saved conversations right away. Connect [Codex CLI](#connect-a-local-codex-cli) (the default) or [Claude Code](#connect-claude-code).
3. Open **Main chat** and [try two assignments](#try-two-assignments). To work in an existing folder, add it under **Settings → Authorized projects** and mention the project's name in chat.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme/en-dark.png">
  <img src="docs/screenshots/readme/en-light.png" alt="English main chat with a release-notes assignment, its result, and the EN language icon next to the theme toggle">
</picture>

*Running application with sample data.* [Light screenshot](docs/screenshots/readme/en-light.png) · [Dark screenshot](docs/screenshots/readme/en-dark.png)

<details>
<summary>Mobile layout</summary>

<img src="docs/screenshots/readme/en-mobile.png" width="320" alt="Main chat on a narrow screen with collapsible navigation and a fixed composer">

</details>

### Connect Claude Code

1. Install and sign in to [Claude Code CLI](https://code.claude.com/docs/en/quickstart). Check `claude --version` and `claude auth status`. Use a version supporting `--restricted` and `--safe-mode`. We tested the local protocol with 2.1.336. Continuum searches PATH and `~/.local/bin`.
2. In **Settings → Executor connections**, click **Check Claude Code** to verify the command and sign-in. Choose **Claude Code** under **Default executor** and click **Save executor settings**.
3. Main Bot uses Claude Code for chat, Trending filtering (including existing watches) and new assignments. Existing work keeps its executor for follow-ups and scheduled runs. To use Codex for coding, choose it for a custom Bot or a manually created goal. Failures never switch CLIs automatically.

On a first single-Bot assignment in a selected project, Claude Code can receive your original instructions first, followed by the Bot settings and acceptance criteria. The CLI still starts in the selected project with the existing folder and tool permissions. The first writer in an ordinary project team can also see the full request before its specific assignment. A Claude reviewer can see the original request separately from the writer’s report. The reviewer keeps read-only access and must independently verify the files. A missing verdict cannot count as approval. For a first delivery with named protected sources in one assigned folder, Claude gets a reminder to locate them in that folder. A search suggestion requires search permission. No additional paths or file access are granted.

If the terminal is signed in but the desktop reports an unavailable connection, click **Check Claude Code** to refresh. An explicit credential or endpoint in the launch environment takes precedence. When both are absent, Continuum checks the `env` section of the user's `~/.claude/settings.json` (or `settings.json` under an absolute `CLAUDE_CONFIG_DIR`). It passes `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` and the same configuration's `ANTHROPIC_BASE_URL` only to Claude child processes. Keep secrets out of project files. The check does not send a model request.

Some gateways also require `ANTHROPIC_CUSTOM_HEADERS` and model routing. Restricted Claude runs use the same user configuration for these headers, `ANTHROPIC_MODEL` and the default Opus, Sonnet and Haiku model variables. If you export connection settings, the endpoint and credentials must match that configuration for Continuum to fill in missing headers. To test a real conversation and a two-folder read through a temporary Continuum Bot, run `pnpm test:claude`. This uses Claude quota and generated test data. To reproduce a desktop launch without shell-specific Anthropic overrides, run `pnpm test:claude --user-settings`.

Claude Code sends the selected content to its model and uses its own quota. Interpretation runs in a temporary directory without file tools or saved CLI sessions. Assignments support images, session resume and direct file reads and edits in the assignment folder. Shell commands, browsing, MCP and interactive approvals are unavailable. Choose Codex for running tests or visiting websites. If Continuum restarts during a Claude run, verify the outcome before starting more work.

### Connect a local Codex CLI

Continuum uses a signed-in copy of the `codex` command on your Mac. It can also find the CLI bundled with ChatGPT or Codex when those apps are installed in an Applications folder.

1. **Check in Continuum first.** Open **Settings → Executor connections** and click **Check connection** next to **Codex App Server**. If it shows **Ready**, you can start an assignment.
2. **Check the command in Terminal.** Run `codex --version`. If it prints a version, continue to the sign-in step. If Terminal says `command not found` and you use Homebrew, run `brew install --cask codex` and check the version again. Other installation options are in the [official Codex CLI guide](https://developers.openai.com/codex/cli/).
3. **Check sign-in.** Run `codex login status`. A message such as `Logged in using ChatGPT` confirms you are signed in. If you need to sign in, run `codex login` and follow the prompts. Click **Check connection** again in Continuum.

If Terminal can run Codex but Continuum reports **Codex CLI executable not found**, run `dirname "$(command -v codex)"` in Terminal. In `~/Library/Application Support/Continuum/workbench.json`, set `codexBinDirectory` to the directory it prints. Keep any existing settings. If the file does not exist, create it using this example and substitute your own directory.

```json
{ "codexBinDirectory": "/opt/homebrew/bin" }
```

Quit Continuum with ⌘Q, reopen it, and click **Check connection** again.

## Run locally

To run the web app from source, use Node.js 24.x (24.10 or later) and pnpm 10.4.1 on macOS. Run these commands from the repository root. For an empty workspace, first copy `.env.example` to `.env` and add `CONTINUUM_SEED=0`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open **<http://127.0.0.1:4317/>**. The service prepares the database on startup and includes offline demo records by default. Use `pnpm start` if the web assets are already built.

Click the language icon next to the theme button in the upper-right corner (it shows the current language, **EN** or **中**) to switch between **English** and **简体中文**. Continuum starts in Chinese for a Chinese browser or desktop locale and in English otherwise. It remembers your choice. Messages, project names, and previously recorded deliveries stay in their original language.

To restart the service, open **Settings → Local service → Restart service**. Continuum releases the database, starts a new instance on the same port and data directory, and refreshes when it is ready. Active work may be interrupted. Check Run monitor before restarting. This works with launch methods that support Node’s `process.execve`, including macOS launchd and `pnpm start`.

The offline demo works before you connect Codex. For live execution, connect [Codex](#connect-a-local-codex-cli) or [Claude Code](#connect-claude-code). The [protocol guide](docs/protocol.md) records the tested CLI version.

## macOS desktop app

Run `pnpm desktop:dev` once per development session. A successful UI build refreshes the window. If the build fails, the previous UI stays usable until you save a fix. Changes to the backend, executors, shared packages, migrations, or Electron code trigger an update. By default it waits for active assignments to finish. To apply it immediately, choose **Restart to update → Interrupt and restart**. Choose **Wait** to let work finish. The app restores the current page and draft after an update and keeps a closed window closed. Run `pnpm install` after changing dependencies.

The development app appears as **Continuum Dev** in macOS. It uses a separate data directory and a system-assigned local port, so it can run alongside the installed app. Open it from the Dock or menu bar. The browser app uses the same icon. Quit from the menu or press Ctrl+C in the launch terminal to end the session. Run `node tests/desktop-dev.mjs` to exercise updates with temporary source and data.

To build the app yourself, install dependencies on a Mac of the target architecture and run `pnpm desktop:package`. Copy the resulting `Continuum.app` to Applications.

Closing the last window leaves reminders running. Reopen main chat from the menu bar. **Quit Continuum** (⌘Q) stops the service. Enable **Start Continuum at login** for a menu-bar-only launch at login. After quitting manually, scheduling resumes when you reopen the app. If the service crashes, the app restarts it. Three failures in a minute prompt a configuration check.

The Mac app sends a system notification when an assignment run finishes, fails, or is interrupted. Click it to open that run, even with the window closed. You can manage banners in **System Settings → Notifications → Continuum**.
When a run needs approval, additional information, or a decision about a disconnected run, the notification opens its inbox card. Requests covered by a prior grant stay quiet.

Before switching an existing workspace, run `pnpm desktop:test` against the packaged app. It uses temporary data to check background reminders, crash recovery, and quitting. Wait for active assignments to finish, disable the old launcher, confirm the port is available, and back up the data directory. In `~/Library/Application Support/Continuum/workbench.json`, set `dataDirectory` to the existing absolute path. Set `codexBinDirectory` if you need a particular Codex CLI. Reusing the directory preserves paths referenced by historical records. To roll back, quit the desktop app and restore the old launcher. The default local port is 4317.

### Publish a Mac release

Ask the repository agent to release, or run `pnpm harness release`. GitHub Actions builds and tests the tagged commit. The harness downloads the public ZIP and checks its size, SHA-256, and app version. To finish an interrupted release, run `pnpm harness release --resume TAG` with the tag from the original run. [Release and recovery](docs/harness.md#publish-a-release)

## Try two assignments

> Watch GitHub Trending for new tools that non-developers can use. Tell me when you find something worth trying. Also remind me on Friday morning to prepare for the weekly meeting.

- Main chat confirms both arrangements. A watch reports new matches, while a daily report arrives on schedule even if there are none. Failed reads are recorded separately.
- **Check progress** reads existing records and preserves the composer draft. Use **Reply** under a delivery to change that assignment’s instructions. Replies quote the original message. Starting from an assignment quotes its title. Follow the quote to revisit the source, including after a reload.
- Open **Inbox** at the bottom of the sidebar to review pending requests. Select **…** (More tools) beside **Settings** for Daily briefing, Activity, Run monitor, Permissions, and Memory manager.
- **My assignments** shows schedules and history. **Daily briefing** collects deliveries and pending decisions. Expand **Related records** to trace a result.
- **Run monitor** shows active, scheduled, paused, and decision-blocked assignments, plus CPU and resident memory for the service and its children. Open a linked run from the process details. Sampling runs while the monitor is visible.
- Press ⌘K to focus the composer. Main chat uses ⌘↵ to send by default.
- Scroll up in Main chat, a Bot conversation or a group thread to see **Jump to latest** above the composer. The down arrow expands to **New messages below** when a new message or a reply to the last turn arrives. Click it or press Enter while focused to catch up without clearing your draft.
- Use **Copy code** above a code block to copy its contents, including indentation and blank lines. The language tag, Markdown fences and surrounding text stay out of the clipboard. Long lines scroll inside the block.
- Below each table, choose **Markdown** to copy just that table’s source, including links and alignment, or **Spreadsheet** for tab-separated cells. The latter keeps the header, blank cells and link labels, and prefixes formula-like text with an apostrophe. Signed numbers and percentages stay numeric. Only the selected table is copied.
- On wider screens, the markers are centered vertically along the left edge of main chat. Hover over a marker to preview a question and its reply, then click to jump to the message. Open **Conversation outline** to browse by title or load earlier questions.
- The workspace header stays in view as you scroll any page, including **My assignments** and assignment details. You can switch the language or theme there, or open navigation in a narrow window.
- In **Main chat**, select the count in the header to review pending decisions or check running work. When space is tight, **Main Bot** and **Daily briefing** appear as icons.
- In **Decisions**, the title and the **Pending** and **Decision history** tabs stay in view. Select a request to read its details beside that row, or directly below it in a narrow window.
- Settings starts with **Authorized projects** and **Connectors**, followed by preferences, usage and diagnostics. Use **Settings sections** on the right to jump to a section or see which one you are reading. In a narrow window, choose a section from the dropdown below the header.
- Under **Settings → Appearance**, choose **Follow system** (the default), **Light mode**, or **Dark mode**. The toolbar theme button switches to a fixed theme. Choose **Follow system** again to resume automatic switching.
- Use the font preview in **Appearance** to compare typefaces for the interface, chat messages and composer, and code. Each choice is saved on this device. Choose **Other installed font…** to enter a local font name. If it is unavailable, Continuum uses the default font for that part of the workspace.

The built-in watch source is GitHub Trending’s daily list. Reports and reminders can run once, daily, twice daily, or on weekdays in local time. For example, “Report the latest news from this website twice a day” uses 09:00 and 18:00. You can also specify both times. A direct request such as “Report the latest news from https://example.org/ twice a day” can be scheduled locally while Codex is unavailable. Continuum keeps the schedule and sends it to Codex with each run. Codex prepares that edition of the report. Reminders arrive in main chat and as system notifications in the Mac app. Click a reminder notification to open its assignment. If the machine is asleep or the service is stopped, the catch-up message in chat includes its originally scheduled time.

### Work from a table or document

In main chat choose **Attach files**. Attach up to four differently named files (48 KiB of selected text total). Use UTF-8 CSV, TSV, Markdown, TXT, JSON or log files. For PDF, PPTX, XLSX and DOCX, preview the text before attaching. Describe the task, for example “Total sales by region and check the figures against the notes”. Select the project first if you need to save a report there. Sending starts an immediate assignment for Main Bot. Use an explicit @Bot or a sequence of @Bot steps to delegate it. Each named step receives the submitted text. The Bot is instructed to use that text directly. Attaching a file does not copy the original into the working folder or grant access to other files with the same name. Reply on the original assignment to add material for a continuation.

To review screenshots as a team, paste your screenshots into a **new** message. Name 2–6 distinct Bots using a separate step per Bot. Confirm each name and provider under **Share these images with each named Bot** before sending. Each listed Bot receives the same original images, in order, for its own step. Changing the message or images clears confirmation. Image reviews do not use automatic team selection.

For a file such as `expenses.csv`, start with a writer and use `→ @Reviewer` on the next line. With no project selected or folders assigned to these Bots, you can also check **Share a new folder for the output file**. The first Bot writes there. Later members get read-only access for this task. The folder starts empty and the app keeps the screenshots separate.

```text
@Compare Compare the order lines and total between these two screenshots.
→ @Check Read both originals, verify the arithmetic and write a bug report.
```

With at least two Bots opted into automatic assignments, you can select **Let Main Bot assemble a team for these files** on a new document task. Check the candidate names and choose a shared project if members need to exchange files. Main Bot plans from your caption and eligible roles. If you choose a new shared folder and name an output file, it also sees who can write files, open them or only read the attached excerpts. It needs a writer and a separate member who can review the actual file. If the candidate list cannot support that pair, planning stops before using model quota. Only assigned members receive the attachment text. Planning uses model quota. An invalid plan stops before dispatch. You can retry from the unsent message. For images, follow-ups and named assignments, use the existing single Bot or explicit steps as applicable.

When no project is selected and none of the assigned Bots has a configured folder, a team producing only explicitly requested office documents or spreadsheets uses the file delivery checks. For software work, include the requested source files or select the development project.

For an unencrypted PowerPoint file (`.pptx`) up to 5 MiB, choose 1–16 consecutive slides in presentation order. Check the preview before attaching. It includes ordinary text boxes and tables, skips slides and shapes marked hidden and omits speaker notes, charts and images. Covered or off-screen text may appear. Only the file name and confirmed text with slide numbers enter the draft.

For an unencrypted PDF up to 10 MiB, preview 1–16 consecutive pages locally. The file name, page numbers and selected text count toward the ordinary draft flow. The combined attachment text limit is 48 KiB. Images are omitted and scanned pages need OCR first. Check column order and sensitive text in the preview. A PDF may contain text that is invisible in the rendered page.

The draft and outgoing queue keep the text locally. Submitted text is masked for recognized secrets, saved with the task and passed to the chosen executor, which may use a remote model. Only attach material you can share. The chat shows file names. The original files are left in place. For an unencrypted XLSX or DOCX file up to 5 MiB, choose one visible worksheet and row range or a range of body paragraphs. Only the selected text, coordinates and file name enter the draft. The original archive stays local. Excel uses raw stored values. Dates may be serial numbers and cached formula results may be stale. Word omits images, headers and footers. Check the preview for sensitive content and unsupported formatting. If the document is too large or incompatible, export just the needed range as UTF-8 text.

### Check requested files

In a new shared document folder with one author followed by a different read-only reviewer, use **Add a requirement** on the team progress card while the author is working. Enter a correction for this file, keeping its name and scope unchanged. Confirmed text also reaches the reviewer. A Codex acknowledgement or linked Claude Code answer confirms receipt. Check the actual file for compliance. The card preserves delivery status, including uncertainty after a disconnect. There is no automatic resend. Corrections share a limit of 4,000 characters per assignment and can consume additional model quota.

For a team handling attachments without a project, choose “Share a new folder for this assignment”. This works for automatic teams and explicit @ steps on separate lines. Only unbound members can join. Each task starts with its own empty folder, so members can inspect the same files while retaining read-only restrictions. The folder stays with the assignment for follow-ups and does not become an authorized project.

You can also let the Bot choose names. With no output paths specified, an initially empty private task folder (including a team’s shared task folder) can show up to eight new documents from completed edits or final replies. Each file must exist locally. A successful Claude Code Write or Edit in a team task can pass the file to a reviewer even if the writer replies with a short acknowledgment. Supported formats are Markdown, TXT, CSV, TSV, JSON, PDF, DOCX, XLSX and PPTX. Existing projects and nonempty folders are excluded. The list can include intermediate work and cannot tell you whether anything is missing. Specify exact names when completeness matters.

Give each requested output its own line, for example “Deliverable: reports/sales.csv”. You can also end a request with “Save as reports/sales.csv”. Quote names containing spaces. Use project-relative paths and select a shared project for team work. Up to eight paths are compared with the baseline taken before execution. The receipt above the reply distinguishes new or modified nonempty files from empty, unchanged or unavailable outputs. Links, executable files, hidden paths and paths outside the project do not qualify.

In Chinese you can also start a sentence with a direct command such as `提交 report.json，包含逐项金额。另交付 summary.md。` Keep a space before each relative document path. For ambiguous instructions, lists or names with spaces, use a separate labeled line per file. Naming a report this way preserves any software checks required by the team plan.

For a generated report, you can write `根据 orders.csv 生成月报表 report.csv。` For several documents, specify the count and describe the format of each file on the same line, such as `交付两份文件。summary.md 首行为标题。另交付 items.json，只有 rows 数组。` Use separate labels for complex lists, duplicate names or paths also mentioned as inputs.

If a Codex writer replies only “Done” and no edit or reply identifies the output, the final read-only reviewer can also receive simple relative document names from successful commands in that new shared folder. Continuum passes up to eight existing paths. Commands and file contents stay out of that list. Files introduced after handoff are excluded from the receipt.

For both named and automatically collected documents in a shared folder, Continuum checks that the version available to the final read-only reviewers is still there at delivery. A file replaced during review needs a new review and has no download link on that receipt. Other unchanged outputs keep their own download links.

By default the reviewer puts the verdict in their chat reply. Specify explicitly if the file itself must contain a verdict. A read-only member reviewing earlier work can close with “Review verdict: Failed”, “Review verdict: Needs changes”, “Review verdict: Blocked” or “Review verdict: Unverified” on its own line. For ordinary teams, Main chat flags these outcomes from the last review stage even if a separate summary follows. Eligible originals stay downloadable for comparison. A verdict does not trigger edits. Check the contents yourself when there is no explicit review.

For a closed JSON report, name all the top-level fields, for example “提交 report.json，只有 rows（明细数组）、total（合计）。” Continuum can catch missing, renamed or extra fields and check that the declared array is present. Check the figures separately.

Continuum reads new and modified JSON, CSV, TSV, plain text, Markdown and log outputs up to 256 KiB locally. It checks for blank or unreadable UTF-8 text, invalid JSON syntax, inconsistent table widths and quoting errors. CSV uses commas and TSV uses tabs. You can write `交付 stock.csv，首行为 lot,left，按 lot 升序。` The receipt checks the column names and their order. Review row selection and sorting separately. Larger files and other formats get metadata checks only. The receipt stores labels, never the file text. Review the actual values and conclusions separately. In a selected project, an explicit request such as “提交 report.json，包含 rows 数组，每项只有 id、total” also checks every row for missing and extra keys. The order of those keys does not matter. An empty array has no rows to check. For an explicit integer sum such as “提交 list.json，包含 rows（对象数组，每项只有 code 字符串和 count 整数）、overall（所有 count 之和）”, Continuum also recalculates the total from the delivered rows. Amounts and totals must be safe integers. Compare against the source separately, since omitted rows and a matching lower total can still balance.

For a complete project report, try “读取 stores.csv。保留其他文件原样。提交 report.json，只有 stores 数组，按 store 升序列全门店。每项只有 store、status。” With an eligible table, the receipt flags missing, duplicate and unknown IDs. The CSV stem must match the array name, and the first column must contain unique short IDs beginning with a letter. Check the actual status and any filtered list separately.

For approved edits in Chinese, specify that unchanged text and punctuation must remain intact and request one renumbered clause per line, without the old labels. When protected originals unambiguously define the final clauses, the receipt distinguishes missing, duplicate or altered wording from an incorrect insertion. Review the title, numbering and other ordering separately.

For integer calculations in a selected project, name the source and output and ask to keep the original unchanged. For example, “读取 ledger.csv。净额 = 本期 gross - 退款 refund - 手续费 fee。提交 report.txt。保留原件原样。” The worker can see locally calculated subtotals for up to twelve rows. When the last step sums batches from a second table, state the common key, eligible status, date column and inclusive deadline. With a clear rule, workers see the adjusted values. Otherwise the incomplete figure stays hidden. Workers still need to check the applicable rows and the final result. For a single JSON output, explicitly name the row identifier and the adjusted field, list all item fields and require integer amounts. Continuum can then compare the reported amounts with the original tables. A mismatch prevents downloading the file from its receipt, even after a favorable review. For a replenishment order that specifies how to restore safety stock in whole packs and requests only items needing purchase, the receipt also flags missing, duplicate and unnecessary items. Check other selection rules and the order quantities separately.

For a single project TXT file, you can specify an identifier mask in Chinese, for example “交付 list.txt。会员编号只显示后四位，前面加四个星号。每行按「组名 | 脱敏会员编号」排列，不加标题。” Continuum checks the column count, asterisks and length of the visible suffix. A mismatch prevents downloading that file from its receipt. Review the suffix against the original and check other columns for private information.

For a request such as “根据 orders.csv 检查订单是否逾期。交付 late.json。保留其他文件原样。”, Continuum can also verify that the named source in the selected project stayed unchanged. The same applies to eligibility checks such as “读取 stores.csv 和 policy.md，判断各门店能否展示新品。交付 list.json。保留原件原样。” Project permissions still apply. For allocations, name both tables and their roles, for example “把 jobs.csv 的工单分配给 staff.csv 的技师。交付 plan.json。保留原件原样。” Both originals are checked.

Choose “Download” on a new receipt to save a copy. This works for supported document and media files up to 32 MiB each. A changed file, a replaced path or revoked access blocks the download. The original stays in its task directory. Opening the filename, finding text and previewing an image also check the recorded file version. Older receipts without version records retain live links to the current file.

Use “Download … files as ZIP” on a receipt with at least two downloadable outputs totaling up to 32 MiB. The archive includes just those files. It keeps base names, removes directories and distinguishes duplicates with a number. The browser checks all versions and permissions again before saving. If any file changes, no partial archive is saved. Individual downloads are still available for larger sets.

To pass part of a checked CSV or TSV to another Bot, select **View table** on its receipt in the main chat. Pick a column and search for text, or match a whole cell such as `EUR`. Open **Choose columns** to keep just the fields the next team needs. You can filter by department and leave that column out of the handoff. Use the column numbers when headers repeat. The preview and chart use those fields. **Add rows to draft** includes the selected headers and all matching rows across pages in their original order. Review the draft and recipients before sending. The original and the Excel export still contain the full table.

To compare up to 32 matching rows, open **View table → Show chart**. Choose a label and a numeric column, add a unit if useful, and save a PNG locally. Every matching row is plotted in table order. Negative values extend to the left of zero. Narrow the filter if the chart has too many rows. Empty values, formulas and zero-padded codes are not plotted as numbers.

To ask another Bot about just this chart, select **Add chart to draft**. It attaches the PNG, including the number of displayed and total rows. Other draft items stay in place. Check all attachments and confirm named image recipients before sending.

For a CSV or TSV that passed the table check, select “Excel” to preview and save an XLSX copy locally. The first row is pinned for filtering. Values stay as text unless you explicitly select numeric columns. Leading zeroes, identifiers longer than 15 digits and formula-like strings stay as text. Exports support up to 32,000 cells, 16,384 columns and 32,767 characters per cell.

For calendar import, ask a team to write and verify a CSV or TSV with columns `title,start,end,location,description`. The last two columns are optional. Use times such as `2027-03-15T23:45+08:00` or `2027-03-15T15:45Z`. On a completed receipt select **Calendar**, check all 1–200 events and choose **Download .ics**. The preview uses the original offsets and identifies overlapping events by list number, even across time zones. Events that meet end to start are adjacent. **Show only overlapping events** filters the preview. The file always includes every event. This only saves a local file. Events, attendees and invitations in your calendar are untouched.

For editable slides, ask for a Markdown briefing with one `# Title`, an optional short subtitle and `##` sections with short paragraphs or simple lists. Choose **PowerPoint** on the checked `.md` or `.markdown` receipt, review each page and download the PPTX locally. Each section starts a new slide. Longer lists continue across slides with up to four points per page. Keep titles and points within two lines each. The limit is 24 slides including the cover and 48 KiB of Markdown. Emphasis becomes plain text and links use their labels. For tables, images, nested lists or long reports, use the original. The preview and download both check the source version.

For a checked `.md`, `.markdown` or `.txt` report, click “Word” on its receipt to save a DOCX copy on this device. Markdown keeps headings, basic emphasis, list markers and tables. Links and images use their labels or alt text only. Plain text keeps literal characters and line breaks. Large or complex layouts may require downloading the original.

Choose “Add to draft” on an eligible file to pass a copy to a later assignment. The same attachment limits and page, slide, sheet or paragraph selection apply. Review the draft and its recipients before sending. Your draft keeps the selected copy even if the source file later changes. To refresh it, remove the attachment and use a newly checked delivery.

If a reviewer explicitly rejects the content of one valid, named text file, choose **Ask the author to revise** and describe the change. A new task folder keeps your original download intact. The same author receives the old draft, request, findings and source excerpts. The same reviewer checks the new file read-only. This starts two new model runs. The option is available once on a new shared-folder assignment with two distinct members, no project bindings and at most two original sources. The combined text must fit the usual four-file, 48 KiB limit. A revised copy without an explicit pass stays flagged for review.

For an image-based report, inspect the original images and the two providers in the revision dialog. Both members receive the images again only if you check the new confirmation and submit the revision. A changed recipient, missing image or replaced draft can block the handoff.

Use “Request missing or incomplete files” on a receipt to queue a follow-up for absent, empty, unchanged or malformed outputs. The original assignment and project are retained. Paths, file metadata and access are checked again on request and before dispatch. Each receipt can queue one request. The follow-up has a separate check and uses the usual model budget. For ambiguous ownership, unsafe paths or changed projects, review the details and address the responsible Bot explicitly. If the final member is the sole writer, that member handles the request. In a new shared task folder with one author followed by one read-only reviewer, the button names both participants. The author supplies only the outstanding files and the reviewer checks the entire set. Each resumes the original thread and uses model quota. The new receipt calls for attention if the review lacks a positive verdict or the files change during review.

In a selected project, a reviewer may approve a delivery while the file check still finds a missing or malformed document. You can request one repair if both members have access only to that project, the reviewer has read-only folder access and both have enough budget left. The original request must identify protected inputs and new text, Markdown, CSV, TSV or JSON outputs. The repair checks the originals and earlier valid files again. If an original changed, the reviewer withheld approval or an output already existed before the assignment, inspect the receipt before deciding how to proceed.

If the reviewer rejects one newly created project document with a specific finding, use **Return for revision** when offered. Check the filename and both members. Download a copy first to keep the current version. Confirming authorizes the original writer to update that file in place and the same read-only reviewer to check it once more. Both runs use model quota. The original receipt remains visible. A rejection alone never starts a revision.

File identity, modification time and size are evidence of a change. Review content, formulas and conclusions separately. The receipt records the delivery-time check. Opening a supported output rechecks project access and availability.

### How assignments start

[![Task flow from main chat. Immediate work goes into the Codex work queue. When a schedule is due, ordinary work joins the same queue, reminders go straight to chat, and watches check GitHub Trending.](docs/diagrams/task-triggers.svg)](docs/diagrams/task-triggers.svg)

### Start an investigation from a GitHub label

In **Settings → Connectors**, expand GitHub or a GitLab service account to see its watched projects. The group header shows the watch count and any problems. Open a project row for rules and recent events, or use the group’s management button to change watches in the side panel. Continuum remembers which groups you open; a subscription link opens the matching group and project.

In **Settings → Connectors**, choose **Authorize with GitHub**. Enter the one-time code shown by Continuum in the GitHub page that opens, then approve. When Continuum shows **Authorized**, open **Select a repository to watch** and type part of the owner or repository name. Click matches or use the arrow keys and Enter to toggle them. Search again to add more, then choose **Save watched repositories**. Reopen **Manage watched repositories** to add or remove watches. Removing a watch pauses its subscriptions and keeps its history. Your saved authorization works across restarts and with an empty watch list. If the repository is missing, follow **Manage GitHub installation** and select the repositories the app may read. An organization owner may need to approve installation. Return to Continuum and reload the list. Authorize the investigation's local project in Settings.

The app requests read access to issues and repository metadata. Your Mac keeps the credential in Keychain and renews it while connected. If GitHub access is revoked, restore the repository's installation access and reconnect. Existing connections and subscriptions continue to work. Choose **Reauthorize connection** to replace an older credential.

Choose **New subscription**, or tell main chat “When an issue in example/sample is labeled bug, investigate the cause in Amber.” Choose **Issue created** to run once for each new issue, including issues with no labels, or **Specified label added to an issue** to match a label. Choose the local project, preview the instruction, and enable the subscription. Existing issues are skipped when the creation rule starts. The Mac checks about every five minutes while Continuum is running. **Check now** requests an earlier read. The first check establishes a starting point. After a disconnection the Mac catches up from its saved position. A missing history interval needs an explicit new starting point.

Open **Recent source events** to see which subscription matched and follow it to the ordinary assignment. Pause, edit or disconnect in Settings; historical assignments retain their source links. [Connector lifecycle](docs/architecture.md#connector-lifecycle)

### Watch GitLab projects

1. Under **Settings → Connectors → GitLab**, choose **Add service**. Enter `https://gitlab.com` or your team's GitLab HTTPS address, including any custom port and installation path. Your Mac needs network access to that address.
2. If a teammate has registered Continuum on this service, enter the shared **Application ID**. For first-time setup, expand **Register an OAuth application** and copy the displayed **Redirect URI**. In GitLab, open **Edit profile → Access → Applications** (or use your group's application settings). Register a public application named Continuum, clear **Confidential**, select only **read_api**, and paste that exact URI. Save the resulting **Application ID** in Continuum. Use **Application settings → Copy team configuration** to share the service address, ID and redirect URI. Teammates can choose **Import team configuration** on their Macs. [GitLab application registration](https://docs.gitlab.com/integration/oauth_provider/)
3. Choose **Authorize with GitLab** and approve in your browser. On return, search and select your member projects, then save the watches. In the watched project, choose **New subscription → Issue created** to trigger on every new issue, or choose **Specified label added to an issue** and enter the label. Select the local project, preview, and enable. **Manage watched projects** lets you add and remove projects later.
4. The Mac keeps each account's tokens in Keychain and refreshes them automatically. **Disconnect account** clears this Mac's authorization and pauses that account's subscriptions. To revoke the grant on GitLab as well, open **Authorized applications** in GitLab. If authorization expires, sign in again on the same service.

To use another browser or sign in when the callback port is unavailable, select **Manual authorization** in the GitLab card. For a signed-in account, open the **Service settings** gear on the card first. Leave **Callback URL for this sign-in** blank to use the saved address, or enter an HTTPS or local HTTP address you control that exactly matches a Redirect URI registered for this GitLab application. Choose **Authorize with GitLab**. Open or copy the sign-in link. After approving in GitLab, copy the entire redirected address from the browser, paste it back into Continuum and select **Complete authorization**. You can copy the address even if the callback page fails to load. Complete the sign-in within five minutes.

For a signed-in account, open the **Service settings** gear on its card, then **Application settings → Edit application settings**. Enter a local HTTP callback such as `http://127.0.0.1:43891/team/callback`. Save, select **Copy callback**, and enter the same **Redirect URI** in the GitLab application. Clear the field and save to restore the default. A callback edit preserves current watches. After changing the Application ID, sign in with the original account to resume its watches. Changing the service URL disconnects the old service and retains its history. Sign in and choose projects on the new service.

## Continue in main chat

When you choose the same project for three similar investigations, Continuum offers to remember it. For example, interrupted subagents can recur under different accounts and dates. Confirm the suggestion once. In **Settings → Main chat memory**, suggest mode preselects the project and automatic mode uses a clear match directly. Naming a product keeps its log investigations scoped to that product.

**Send and read history.** A sent message appears immediately. You can start typing the next one while it is in flight. If it shows **Delivery unconfirmed**, use **Retry sending** on the message to retain its original reply target. Chat opens on recent messages. **Earlier messages** pages back without moving the passage you are reading. Reconnecting catches up on messages and approval changes.

An executor can explicitly send an intermediate result or question to chat. Ordinary progress appears in one line per assignment above the composer. Open that line for the run record. It disappears when the run finishes.

**Open a report file.** When a delivery includes an available project file, click its filename in chat to open it on your Mac. Files mentioned later in a long report are also listed below its preview.

**Supply missing information.** Reply beneath the question. You can answer in several messages and ask what is still missing. Once enough information arrives, Continuum continues the original assignment.

**Choose a project.** Mention a project name in your request. Continuum matches each assignment to **Settings → Authorized projects** and asks in chat if the project is ambiguous or needs authorization. If a folder disappears before work starts, Continuum posts one notice. Restore the folder or confirm its new location in that notice to continue.

**Handle approvals.** Codex assignments in existing projects use auto-review by default. Ordinary commands and file changes run in the project sandbox. When an action needs extra permissions, Codex reviews eligible requests and decides whether to allow or deny them. Requests that need your decision appear in chat under **Review**. You can allow once, deny, or choose **Allow future requests** when available to reuse your decision for matching requests in the current session. For a redacted command, choose **View full command locally** before approving it.

## Data and execution

The desktop app stores its database in `~/Library/Application Support/Continuum/data/continuum.sqlite` by default. Running from source with `pnpm dev` uses `.local/continuum.sqlite` in the repository. The API listens on loopback. Independent assignments run in a dedicated writable directory. Existing projects keep their authorized policy. If a run disconnects, Continuum checks the provider’s records before continuing. [Local configuration](.env.example)

The composer shows token usage for interpreting chat. On narrow screens, recorded usage appears to the right of **Check progress**. Draft image thumbnails share one row above the editor. Assignment details show execution and filtering usage. Settings totals the inputs, outputs, and tokens reported by both CLIs. These totals do not measure cost. Missing reports appear as **No usage recorded**. Cached and reasoning tokens are counted once.

Claude Code usage is recorded per invocation, including cache reads and writes in input. Short-lived Codex calls read `turn.completed.usage` from `codex exec --json`. Assignment runs track cumulative `thread/tokenUsage/updated` snapshots by thread. For daily, monthly, or session reports from local logs, see [ccusage](https://ccusage.com/guide/codex/).

## Development and verification

```sh
pnpm harness status
pnpm lint
```

PRs into main must pass the documentation link check, lint, TypeScript checking, and regressions for approvals, restart recovery, and duplicate execution. The [PR workflow](.github/workflows/pr-lint.yml) lists the exact commands. Run the full `pnpm test` suite, `pnpm build`, or the post-build `pnpm test:e2e` as appropriate to the change. Browser tests use a temporary database on port 4389 and accept `CHROME_PATH`. `pnpm test:codex` uses a real signed-in model and consumes quota. On macOS, build first and run `node tests/desktop-resume.mjs` for a live approval, quit, restart, and original-thread continuation test.

On macOS, run `pnpm desktop:package` and then `pnpm desktop:test:approvals` to test the packaged app with the signed-in Codex executor. It uses a fresh profile for each of four quit points on a redacted command card. It checks what happens before a decision, after preview, immediately after allowing once, and immediately after denial. Each case resumes from the old progress message and verifies one delivery after reopening.

Run `node tests/desktop-named-continuation.mjs` with the same build to check two projects. It quits while one assignment is running, reopens the app, and asks to continue that assignment by name in a reply to the other. It checks the original thread, the file written in each project, and the delivery after a third launch.

Run `node --test tests/followup-evaluation.mjs` to replay main chat follow-ups with the signed-in Codex interpreter. It uses temporary profiles and a controlled worker to check which assignment receives each message, including after a restart.

`node --test tests/followup-worker.mjs` also runs a real worker. It checks that a user can relax a request after restarting and receive a result based on two randomly tagged local headlines.

Push the work branch and run `pnpm harness pr submit --issue N` to enable auto-merge and follow it into **main**. Fix failed checks on the same branch, verify and push, then resume with `pnpm harness pr watch <PR-number> --finish`. After merge the harness switches back to main, fast-forwards it, and cleans up eligible local branches. [Branch cleanup](docs/harness.md#branch-cleanup)

Start with the [developer handoff](docs/development-handoff.md) to trace a message into an assignment and find its tests. See also the [architecture](docs/architecture.md), [local API](docs/api.md), [Codex protocol](docs/protocol.md), [repository harness](docs/harness.md), and [interface design](design-demos/macos/direction-approved.md).

## License

Continuum is licensed under the [MIT License](LICENSE).

## Main Bot and custom Bots

Main chat is the built-in Main Bot. Start with no custom Bots and keep your existing conversations, memory and assignments. Click **Main Bot** beside the chat title to set responsibilities, notes and the default executor. This choice also appears in **Settings → Executor connections**. Models are selected automatically. When upgrading from separate settings, Main Bot keeps the executor previously selected for new assignments.

Main Bot handles ordinary assignments and can delegate to custom Bots. New work keeps its assigned role, notes and executor. Existing assignments retain any pinned model. Keep credentials out of notes. Main Bot is excluded from its own delegation list.

Set working folders in Main Bot settings to give new work a default location. When you select an authorized project outside that list, the assignment uses only that project. Delegated Bots keep their own folders. Changing these defaults does not move earlier assignments. Recreate folder-bound work after changing its access.

Main Bot settings show daily usage for chat and filtering alongside assignment runs. Each interpretation call (including Bot Creator drafts and retries), Trending filter call and Main Bot execution counts once. A single request can consume several calls. A limit of zero is unlimited. The token threshold checks only reported usage before new calls. It cannot stop active work or enforce a spending cap. Counts reset at local midnight.

At the limit you can still check progress, pause a selected assignment and send work directly to a custom Bot with `@Name`. Automatic delegation uses Main Bot for interpretation and the selected Bot for execution.

### Create a Bot from a short request

Open **Bot Creator** below Main chat, even in an empty workspace. Describe a recurring job, for example “Compare receipts by ID, flag conflicting amounts and list duplicates.” Browse examples by type of work, such as ticket triage or inventory checks. Selecting one adds it after any text you wrote. Before editing or reloading you can switch examples or choose **Undo example**. Review the result, then click **Draft a Bot**. The creator uses Main Bot’s current executor and daily allowance. Leave out credentials and private data. If the job is unclear, it can ask one question before drafting. Each suggestion can preview what the Bot will deliver. Select one to fill in the answer, edit it or write your own, then submit.

Review the proposed responsibilities, skill steps, completion criteria and sample task. Edit any field or describe a change and choose **Update draft**. Select **Keep this name for revisions and new answers** to keep the current name on future drafts. Renaming manually or restoring a version can still change the name. The design, pending text and permission choices survive a refresh in this tab when session storage is available. Restoring it makes no model call. **Start over** or successful creation clears the saved design. Choose Codex or Claude Code for the new Bot. It starts in a separate read-only folder without connected sources or desktop access. File writing and automatic assignment are opt-in.

If the creator asked a question, expand **Original request and answer** on the draft. Choose **Answer again** to try a different suggestion or write your own. **Draft from new answer** sends the original request, question and new answer. The earlier draft stays available for comparison, and any unsent changes stay in the editor.

After a revision, open **Compare versions**. Select one of the last five drafts to see which fields differ. Use **Restore field** for one change or **Restore this version** to swap drafts. You can recover the version you just replaced. This uses no model calls and leaves pending text, executor and permission choices alone.

To adapt a specialist, click **Start from a Bot** on the creator’s first screen. Pick a custom Bot, preview its role and choose an enabled skill or **Role only**. **Use this setup** makes a local draft. The new Bot gets an independent copy of the selected skill or a general checklist you can edit. Chats, memories, access and automatic assignment stay with the source. Any text already in the box becomes a pending change. Check the copied content before asking the model to revise it.

**Create and open chat** saves a normal custom Bot with its own skill. Check the sample message and send it when ready. By default it is only an unsent draft. Select **Keep the first task as a private chat example** before creation to keep a copy on this device. In an empty private chat, **Try the saved example** fills an empty composer. To edit or remove it, open **Edit Bot → Advanced settings → Private chat example** and save. This leaves your messages and drafts intact. Use **+** or **Create manually** to set up a Bot without a model call.

### Chat directly with a Bot

Main chat and direct Bot chats open on the latest 80 entries. Use **Earlier messages** at the top to load another page. New replies keep your place while you read older messages.

In Main chat, an active Bot conversation or a group thread, press **⌘F** or **Ctrl+F** to find text in saved questions and replies. You can also open **Conversation details → Recent activity**. The search includes older pages in the current conversation. Press Enter for the first match or select a result to jump back to the original turn. Use **Earlier matches** for the next 25 results. Press Escape in the search box to clear the query. Searching keeps your draft and leaves unread replies pending until you view them.

Choose **Request a review** beside the private message composer. Select one to three independent reviewers and enter exactly the material and instructions to share. Each Bot uses its own shared guidance, quota and a separate read-only workspace. Project folders, private notes, task records and the chat draft stay out of the handoff. Answer a question on the review card to resume the asking Bot. Independent members continue and completed steps stay complete. The current Bot owns the single final reply in this topic. If a step fails, the card reports where work stopped. You can end a paused review without a final report.

In a private topic open **Conversation details → Bot settings → Routines and subscriptions**. Save daily or weekly instructions with a time zone and choose this topic or history only. Each run uses this Bot’s current permissions, quota, notes and topic record in a fresh CLI session. A test run performs real work. The service checks due slots while running and catches up once after downtime. Missing clock times are skipped and repeated times run once. Pause cancels queued checks, leaving active work alone. Changes to access or archiving pause the schedule. Resume after review.

**Changes only** asks the executor to return exactly `NO_CHANGE` on a verified quiet check. This depends on its assessment. Failures and missing answers remain visible in run history, and are also delivered when the topic is selected. Expand the last 15 runs for status and details. Assigned connector subscriptions keep their event filters and Main chat delivery. Toggle them here or follow the edit link to Settings.

In **Conversation details → Bot settings** (or **Members** in a group), open **Task record** to keep confirmed requirements, objectives, progress, questions, deliverable references and next steps across turns. Only explicitly saved text is kept here. Edit or clear the fields and save to replace the record and start fresh execution context. Changes to the roster, execution environment or access reset affected records. Chat history remains visible.

Use **Conversation details → Bot settings → Proactive updates** to choose one private destination per Bot. Watch new or newly labeled issues from a connected GitHub or GitLab repository with recent-event access. You can also watch a granted project's Git HEAD or the metadata of an existing regular file by relative path. This reads no file contents or diffs.

Saving starts a new baseline. While Continuum runs it checks once a minute and groups deferred changes. Defaults are three notices per local day, at least 30 minutes apart, with quiet hours from 22:00 to 08:00. Draft follow-up fills the composer and waits for you to send. Stop anytime. Archiving the topic or changing the project or grants requires opting in again.

**Conversation details → Bot settings → Project knowledge and habits** is a separate opt-in for this Bot. After successful private turns, Main Bot can spend model quota on up to six short, eligible user messages to infer project facts and repeated ways of working. A habit needs evidence in two different messages. Up to twelve notes per scope link to their sources. Review, correct, forget or pause them here. With exactly one working folder, private topics share the project’s notes. Otherwise each topic keeps its own notes. A change of execution environment or tool grants clears the notes and opt-in. Model summaries can be wrong. They provide background only and confer no permissions.

Under **Conversation details → Bot settings → Learn private preferences**, opt in per Bot. Send a standalone message such as “From now on, reply in English” or “I prefer short replies”. Only recognized language, length, order and layout choices are stored with a link to their source. New private topics use the latest choice. Review, correct, forget or pause learning and use here. No history scan or extra model call occurs. Groups and delegated runs do not receive these choices. Changes apply to future runs and leave chat history intact.

During a running Codex private turn, choose **Add to running turn** to deliver new instructions immediately. Only a matching acknowledgement counts as received. This cannot undo completed actions or guarantee the instructions will affect the result. If declined, choose **Queue for next turn**. If delivery is uncertain, check the reply first. Continuum never retries uncertain input automatically. Routines and reviews use separate turns.

In a private Claude Code chat, choose **Add to running Claude Code** while the button is visible. [Streaming input](https://code.claude.com/docs/en/agent-sdk/typescript#sdkusermessage) may reach the current turn after tool use or get a separate reply in the same session. Chat distinguishes queued input, receipt and a [matching result](https://code.claude.com/docs/en/agent-sdk/typescript#user_message_uuids). A match cannot guarantee the answer changed. Check the reply before resending if there is no match. Ordinary **Send** always queues a separate run and remains available on CLI versions without message replay.

Send follow-ups while a private Bot is working. Each queued message runs in order as a separate turn in that conversation. **Withdraw message** keeps the text in the history and stops it before dispatch. It cannot change an active turn or undo its actions.

Click + beside Bots. Enter a name and responsibilities or pick a role template in the upper right. Click the avatar to change it and choose Codex or Claude Code under **Executor**. Expand Advanced settings for notes, automatic routing and limits. Give the Bot a name, responsibilities, a CLI and optional notes. Select its name to chat directly without calling the main interpreter. Unbound direct chats use their own folder and CLI session.

Choose **New conversation** to start a separate thread under the same Bot. The title comes from the first message without a model call. Click the title to switch conversations and review reported token totals. Open **…** beside a conversation to rename, archive, restore or delete it. Archived chats are read-only. Deletion removes a chat from the list permanently and retains local records for run history and usage. Wait for pending work to finish before archiving or deleting.

Under **Advanced settings**, existing **Bot memory** applies to private chats, groups and assignments. Previously accepted assignments keep their saved copy. **Private Bot notes** apply to all private topics of this Bot only. No existing text is moved. Edit or clear either field and save to start fresh private execution sessions. For one topic use **Task record**. Personal and project preferences remain in Settings. Removing a note cannot erase earlier messages, files or externally stored output.

Each conversation has its own draft and CLI context. They share the Bot’s role, notes, authorized folders and daily limits. Changes to files in shared folders are visible across conversations. Upgrading keeps existing messages and the current thread together. Main Bot still has one conversation.

**Drafts** below Main chat counts unsent messages in Bot and group conversations. Open it to preview a draft and return to its exact conversation. Sending or clearing the text removes that entry. Archiving hides it until you restore the conversation. Drafts survive a reload in this tab. They live in session storage, so save important text elsewhere before closing the window.

Use the chart icon in the header to see today’s usage and the current conversation’s token total. Use the sliders icon to edit the Bot. The composer shows the executor and folder count. In a new chat, review folder access and choose a suggested task to fill the composer. Nothing runs until you send. Press Shift + Enter for a new line.

Changing the executor, folders or access starts a fresh CLI session and preserves history. Names, avatars, limits, routing and role keep the current thread. Updated instructions apply on the next message. Earlier context may still be visible to the CLI. Keep credentials out of notes. Direct replies stay out of main chat. Runs remain visible in workspace activity.

Start a new main chat message with `@Editor Summarize these notes` to dispatch an immediate assignment directly. When the @ menu is open, Enter accepts the highlighted Bot or project and keeps the cursor at the insertion point so you can keep typing. You can also select an authorized project. Reply to the result to follow up. Enable automatic assignment in individual Bot settings to let the main interpreter choose by name and responsibilities in the same call. Bot notes stay out of that catalog. Ambiguous requests use the default executor. Assigned work keeps its original profile and CLI.

### Bot working folders

Expand **Working folders** in the editor to pick authorized projects or add local directories. Local additions belong only to this Bot. The first folder is primary. Choose **Make primary** to switch. Folders are used in place. Duplicate or nested folders are rejected.

The first folder defaults to read-only. Codex supports mixed access with a writable primary, or all read-only. Claude Code uses one access mode across all folders, including new additions. These settings control writes. Codex may read beyond the listed paths.

Direct chats, assignments, schedules and subscriptions use the configured folders. An explicit project must be a valid launch folder in the list. Changing the binding blocks future runs of older folder-bound assignments. Recreate those assignments and stop any running jobs separately. Unavailable, disabled or redirected folders never trigger fallback to another location.

### Schedule and limit Bot work

After mentioning a Bot, choose **Schedule daily** and edit the local time, for example `@Editor /daily 09:00 Summarize yesterday’s notes`. Each daily schedule targets one Bot. For GitHub or GitLab events, choose a Bot when setting up a subscription. Each matching event uses the selected Bot’s profile at intake.

In Main chat or a private Bot chat, open **Conversation details → Bot settings → Scheduled assignments**. The list covers all conversations with that Bot. It shows the next local time for each enabled assignment and lists paused or blocked schedules without a next run. A run already in progress can continue after a pause. Select an assignment to review it or pause and resume future runs under **Manage assignment**.

Set a daily run limit or token threshold in the Bot editor. Zero leaves that limit off. Direct chat, assignments, collaboration steps and automated work share the same allowance. **Bot usage** groups runs by local start date. Missing token reports appear as a dash. At the limit, new attempts fail before launching the CLI. A running job can exceed the threshold and some CLIs may omit usage. Main chat interpretation counts toward Main Bot.

### Coordinate several Bots

**Automatic teams**. Enable automatic assignment in the advanced settings of at least two Bots and describe their responsibilities. Pick a project in main chat and describe the outcome. For example, “Have the team review first launch using the requirements and source code. Give me one proposal covering regression risks. Leave files unchanged.”

To use another project for a single team assignment, select an authorized project and check **Use only this project for this team assignment**. Explicitly ask for teamwork in a new text message. Each member gets just this folder. A Bot with a writable folder may edit here unless the step is read-only or the project overlaps a read-only binding. Other Bots stay read-only. Sending clears the selection and leaves private chats and folder settings intact.

For a new request such as “根据 sales.csv 统计金额。交付 report.json。保留其他文件原样。”, Main Bot can first check whether a single project writer can do the entire job. This narrower decision applies when the selected project is the only project in context, there is one eligible writer and no other assignment is in context. If the decision is unclear, the full planning step uses an additional model call.

When an explicit file assignment describes an ordering rule such as “依次往后排” or a per-event charge such as “每次交易扣除手续费”, Main Bot can skip a separate project memory check. A request to remember a project for future work still goes through the normal memory decision.

Main Bot decides whether to form a team while interpreting the request. For a single immediate assignment needing complementary skills, it can select two to six distinct Bots, outline their tasks and ask one member to deliver the combined result. Each member receives the original request and the text results from all earlier stages. For read-only reviews, Main Bot divides the scope among reviewers. Members aim for focused lookups and concise findings. The final member reuses their evidence. Actual usage depends on the task and executor. Each member uses its own allowance. Scheduled work, messages with images and follow-ups on existing assignments do not trigger automatic teams.

If a plan repeats members or has only one, Main Bot can replan once before dispatch. If planning still fails, expand the unsent message to retry, edit the request or remove the local copy. Network retries reuse the original message and key. Removing a local copy cannot cancel accepted work.

Main Bot plans for the roles the job needs, including any you explicitly request. Developers pass on file locations, test commands, results and gaps. Reviewers check the changes independently. A final step marked solely for summarizing uses those reports, with tools disabled for that step in Claude Code. On automatic team steps, Codex retains up to 1,800 tokens per tool result for readers and 1,100 for developers with write access (900 when the current allowance is at most 520,000). A successful managed test with recognized counts returns the counts and exit status without repeating its output. For the latter, Continuum requests automatic compaction after 14,000 tokens of growing history, excluding the fixed prefix. Developers can fetch missing ranges and must verify the current changes and outstanding checks after compaction.

**Team progress** shows the steps in main chat. Members in the same stage share a stage number. Select a task to see its full instructions, a status to inspect the run or **Team details** for the assignment. The live strip above the composer shows current activity. You can collapse the card and revisit completed runs later.

When successive Bots share an authorized project, the next step receives up to twelve relative paths from completed file edits and references in earlier reports. The handoff distinguishes recorded changes from mentions and rechecks file availability and byte size at dispatch. A missing or empty output remains a gap. The recipient must check the content. This list never copies files to a different project or changes access.

In automatic teams, intermediate members share the outcome, references, verification and open questions. For example, a researcher can point the editor to interview notes, describe the sample and flag duplicate responses. The original report stays in chat. References grant no permissions.

When a read-only editor or reviewer needs a specific source, Main Bot can send one earlier member to gather it and the requester to verify it. Both extra steps run read-only in fresh sessions with the original allowances. When Claude Code gathers the missing evidence, the turn limit includes room to reply after a lookup. Reaching the limit leaves the result unconfirmed. An ordinary caveat, a missing permission or an unanswered user question cannot trigger this round.

Long automatic team reports keep up to 32,000 characters after masking. Short fields such as references and open questions are retained before longer text shares the remaining space. Excerpts are marked. A focused evidence request uses the contributor’s previous work, with separate allowances for gathering and independently checking it.

If a team step stops, the main conversation can show its latest public update as unverified progress. It does not count as a final reply. Claude Code can explicitly publish a short progress line while working. A read or search can show completion or failure once its tool responds. A completed search may have no matches. The activity omits paths, search terms and file contents.

Budgeted readers get a limited exploration phase. Codex asks for a final answer before exhaustion. Claude Code limits read-only tool rounds. Required acceptance still runs separately after a successful hand-in.

A metered, read-only member interrupted by an exploration limit can make one automatic hand-in per team from its saved session. It uses the original budget without spending repair or recheck reserves. Manual stops, missing usage and permission requests stay stopped.

After managed checks, Codex can see whether recorded tests cover the latest edit, older checks need refreshing, or failures and access limits remain. A suggestion to hand in leaves required checks and independent review in place.

Automatic Codex writers can request up to eight file excerpts in one read-only sandbox call. Overlapping ranges merge. Identical complete excerpts can be requested again with refresh. Every request checks the current files and compaction clears the comparison history.

To check the scope of a code fix, select the project and request development followed by independent review. Put each source or test path on its own line, such as `Compare file: src/shipping.js` and `Compare file: tests/shipping.test.js`. The reviewer gets a comparison of up to four small source files (16 KiB each) against their contents at the start of development. This can show that tests were unchanged. It covers only the selected files. Links, hidden files and unavailable sources are skipped. Restarting the service preserves the change status but loses the precise edit range. If a named file changes during review, becomes unavailable or falls outside the supported limits, repeat the test and review with a valid selection. An earlier approval cannot verify a new version.

For an existing source file, a direct Chinese instruction like `只替换 src/rule.ts 里的比较运算符。` can also start a comparison. This requires one unambiguous target and the same project and file access for the author and independent reviewer. Explicit comparison labels take priority over inferred source paths. For other test files, include a separate label for each file.

With an authorized sandbox test, you can write `阅读 policy.mjs、service.mjs 和 service.test.mjs。修复这两个源码文件。不得修改测试。验收命令是 node --test service.test.mjs 。` Automatic routing requires a developer and an independent reviewer when both are available. The command must match the saved project test exactly. The reviewer gets change information for the two or three named sources and a separate check that the test file stayed intact.

Automatic Codex developers with a writable project folder can call continuum_check for foreground tests, type checks and builds. In new threads the developer can group up to four independent checks from the same stage. Continuum runs them sequentially in the same sandbox, allows ten minutes per command, returns each result in one reply and passes up to twelve distinct commands and their latest outcomes, prioritizing failures and tests, to reviewers. Cancelling the run stops the active check and prevents queued checks from starting. Each managed process has its own temporary folder inside the project. Continuum removes it on exit if it still belongs to that check. For auxiliary regressions, developers can see when the same command already failed with identical assertions before editing and the passing count has not fallen. The exit code stays visible and the required test must still pass. Ordinary terminal commands remain under executor control. A follow-up in the same developer thread keeps its context budget without repeating the entire team handoff.

Try a short request such as “Have the team add recent searches”. For a simple change, Main Bot can assign an implementer and have the reviewer deliver the result. During a run the card updates with available usage, public progress and reported compactions. Claude tool activity uses generic labels without arguments or drafts.

Claude Code can report interim counts during a team step. They are deduplicated by message and shown while the run is active. Only final reported usage enters daily accounting. Reviewers focus on changed behavior and related tests, expanding when risk or missing evidence warrants it.

For automatic development, the team card shows a separate verification outcome. A pass requires a successful managed test after the last recorded edit and sign-off by an independent reader in the same project. Rerun failed checks with the same arguments to replace their results. Unresolved failures, environment blocks and missing evidence appear as problems in main chat. Multiple writers or missing independent reviewers leave acceptance unconfirmed. A completed step alone does not certify delivery.

If the independent reviewer confirms a specific in-scope defect, Main Bot can schedule one correction and one read-only recheck before any dedicated summary. Both use the original roles, folder permissions and remaining allocations. The team card lists the new runs separately. Blocked checks, missing usage, exhausted budgets, changed permissions and uncertain reviews prevent automatic repair. Failed checks still need a successful rerun with the same arguments. A second failure ends the loop with the evidence intact.

Repair and recheck start with the original request, the specific review finding, recent changed paths, short report excerpts and the latest check results. Older passes and omitted items are marked. A sandbox failure can include a short masked error line. Full results stay in the original runs.

Main Bot estimates each step from its dependencies and risk. Focused, standard and complex steps receive 760,000, 960,000 and 1,200,000 tokens for writing or 160,000, 200,000 and 240,000 for reading. Uncertain work keeps the largest allowance. Independent reviews receive 200,000, 224,000 or 240,000 based on the higher of implementation and review complexity. Missing tiers keep 240,000. Dedicated summaries receive 48,000. The team total includes cached inputs. Planning is separate. Follow-ups on a team assignment draw from the original member’s remaining allowance, including any repair and recheck usage. Expand **Token breakdown** to see how the total is divided.

For new plans with a designated developer and independent reviewer, the first development run has a 520,000, 720,000 or 960,000 threshold and the first review has 120,000, 144,000 or 160,000. That holds back 240,000 for repair and 80,000 for recheck. The next run inherits the original allocation minus actual usage, including any overshoot. Automatic repair needs at least 120,000 left for the developer and 48,000 for the reviewer. A review after a manual retry also needs 48,000.

The initial developer is asked to move to verification at 280,000, 480,000 or 720,000. During a repair, the final 40% of the remaining allocation, up to 240,000, is earmarked for checks and delivery. These are guidance thresholds within each run. Codex receives a live reminder at this point, otherwise at 75%. Claude Code receives its instructions at dispatch. At the run threshold, Continuum interrupts ongoing Codex work or stops Claude Code on another tool cycle. A final answer may already be complete. Usage arrives in batches and can be missing, so the threshold can be exceeded. A budget stop leaves dependent steps unstarted and verification incomplete.

Each member’s total includes follow-ups. The breakdown shows their subtotal separately from the original run. Missing usage or insufficient remaining capacity stops a follow-up before dispatch. **Token breakdown** shows input, cache reads within that input and output. Partial totals count only members that reported usage. Older runs may only have totals. Token counts do not represent a price.

Main chat counts the team as one assignment and shows the active members and their tasks. When this is the only assignment running, select **1 running** to see the whole team's progress. Long reports from automatic teams show the combined result first. Expand **Member reports** for the other members' original findings or open **Related records** to inspect each run.

**Manual teams**. Mention a Bot in main chat. Choose **Parallel task** or **Next step** to add another Bot, or type one step per line.

```text
@Research Summarize these customer reports…
+ @Editor Extract changes from these release notes…
→ @Analyst Compare both results and list open questions
```

In manual plans, each stage receives the previous stage’s text results. For an attachment task in a new shared folder with one writer, the author and later reviewers also see checked output names. You can put `Deliverable: qualified.csv` on the last line and the first author still sees the name. Both modes keep private chats separate and leave files in place. Unbound parallel tasks have independent folders. Independent read-only steps in the same stage can run together on a shared project. Automatic teams can restrict a step to read-only even for a Bot with write access. Manual steps use the configured access of all folders. Steps with write access wait for other team steps using overlapping folders. Failures, missing replies and requests for input stop dependent work. The last Bot handles follow-ups.

When a member needs a detail before the next step, select **Answer @name and resume** in Main chat. Send a text answer for that member. Continuum reopens the original thread and keeps the same assignment folder. The next step waits for their report. You can answer a second question the same way. Reusing the action on an old message cannot restart that step again.

If an intermediate member of an automatic team submits a report and a question stops the team, open **Related records** and review the question under **Bot tasks**. Choose **Continue with existing reports** only if the work can finish without an answer. Remaining members receive the open point and completed steps stay intact. Failed runs, questions without a report and questions from the final member do not support this action.

### Project acceptance checks

In **Settings → Authorized projects**, expand **Acceptance check**. Enter the executable and each argument on separate lines. For `pnpm test`, enter `pnpm` and `test` on two lines. Keep arguments containing spaces on one line without shell quotes. Omit secrets. Select the next automatic development plan or every plan. The default sandbox adds a private temporary directory for each run.

When Claude Code is the developer in an automatic team, choose a sandbox test, for example `node --test`. The project needs write access, the Bot needs file tools and **Preset sandbox tests**, and the local Codex CLI must be available. Continuum runs the saved command through the Codex sandbox before the first edit and again after hand-in or repair. This does not start an extra model turn or give Claude a shell. Use a Codex developer for desktop checks or a preset build. The reviewer still needs to sign off independently.

Continuum first runs the saved sandbox test once to establish a baseline. Desktop tests and build commands skip this step. For auxiliary sandbox tests, repeat the exact arguments before and after edits. A matching Vitest assertion with no decrease in passing tests is reported separately. It still takes a fresh passing test, the required check and independent review to accept the work.

With one Codex developer, Continuum runs the saved check after development and again after any correction, before independent review. Team progress retains the result. Acceptance requires a current pass after the last recorded edit and independent sign-off. Revoke the grant or disable the project to prevent further starts. Interrupt an active run to stop its test.

For a focused Vitest desktop journey, enter the command including a dedicated test file, then fill **Only run matching Vitest tests** with a name or regular expression. Confirm the exact saved arguments, including `-t` and its value. The standard Vitest summary must report at least one passing test. Give each interaction independent setup and assertions so a failure elsewhere cannot mask its result.

**Only use desktop tests with trusted projects.** Project scripts, dependencies and Bot changes run with your account permissions, including access to local files, the network and the desktop. Selecting Desktop alone grants no access. This option covers the next plan and one correction, with a single writable project. Before sending the task, confirm from a trusted Continuum source checkout on a system with Unix file permissions. Substitute your data directory, project directory and exact test arguments.

```sh
node scripts/authorize-desktop-test.ts --trust-local-code "/path/to/data" "/path/to/project" -- pnpm test
```

For a single launch, insert `--single-run` before `--trust-local-code`. This consumes the receipt at dispatch, even if the command fails. A correction cannot reuse it. The team card shows elapsed time and the environment while the check is running, even when collapsed.

Refresh Settings to check authorization. Revoke and configure again if arguments change. Ordinary Bot tools retain their existing sandbox.

### Resume a blocked check

Independent work can continue after a permission denial. The developer tool suppresses identical denied commands for the rest of that turn, including simple `env TMPDIR=…` wrappers.

When a managed test or validation command is blocked before independent review, the team holds the reviewer’s allowance. A successful retry resumes the planned review once all required checks are current. An interrupted reviewer’s original result stays visible. Restarting restores the recovery action without launching a test.

If Claude Code wrote the changes and its final sandbox test was blocked, expand **Resume checks** and choose **Retry in sandbox**. Continuum runs just the original project test. The writer stays finished. A passing test resumes the waiting reviewer. The same reusable grant, project, permissions and any protected test file must still be valid. A spent one-time grant, a new grant with matching arguments or a desktop check cannot resume this assignment. Failed assertions still need investigation.

For Codex changes, expand **Resume checks** in the main chat team card. Review the project and command. In **Settings → Authorized projects**, save matching check arguments or renew a spent one-time grant. Desktop checks still require separate local confirmation. Return to the card and select the check to spend the grant on that retry. Continuum preserves the original record and runs only that test. Cancellation and restart never trigger replay. Once all checks pass, the original reviewer can use the remaining budget for a read-only recheck if access is still valid. The new verdict appears in main chat.

Open **Permissions** from More tools or Settings to review pending approvals, blocked checks, Bot folder access and project tests. Revoke a run or assignment grant to stop future automatic approvals. This leaves running commands and decisions already handed to the CLI unchanged.

Managed Codex checks also support sandbox builds, type checks and lint, for example `pnpm run build` and `pnpm exec tsc --noEmit`. The final edit needs both passing tests and the saved check. Desktop authorization remains test-only. Inspect run details for shell commands, OS permissions or sign-in problems. Unknown commands never receive automatic approval.

A new explicit team assignment requires a team. If planning omits the team, Main Bot can retry once with eligible members. If the project excludes them, check folder permissions or explicitly select the one-assignment project option before sending again.

Solo assignments and Bot chat runs have per-invocation thresholds of 160k, 520k or 960k tokens for light, standard or deep work. Read-only folder bindings use 160k, 200k or 240k. Team limits take precedence. Cached input counts. Usage arrives in batches, so the final cost can exceed a threshold. Codex gets a finish reminder and Claude Code stops on the next tool cycle. Review progress before resuming.

New Codex work threads can read bounded project excerpts with continuum_read. Writable solo runs use the same tool-output and compaction settings as team developers. Managed commands are available only with a fixed writable sandbox. Other threads keep native approvals. A resumed thread keeps its original tools. Claude Code receives focused reading guidance and manages its own context.

Managed checks count toward verification by default. Only an optional sandbox probe declared with `purpose: "diagnostic"` before launch can report a nonzero exit as a warning. Recognized tests, project validations and the saved command cannot use that mode. Permission blocks, earlier verification failures, current tests and independent review still matter.

Within one Codex run, simultaneous managed check requests with identical purposes and ordered arguments share a single execution. Wait for its result. Repeated commands within one batch are rejected before launch. A new call after completion runs again. Cancellation stops queued checks and requests termination of the active process. This does not combine native shell commands or separate Bot runs.

Main chat stays at the top. Use the pin beside a Bot or group to keep it below Main and above other recent chats. Select the pin again to return it to recent activity order. This preference is local to the browser or desktop app. Search by name or active conversation title.

A blue dot marks a new reply in a Bot or group. Select **Unread only** to narrow the list. Open a marked chat to jump to its earliest unread reply, even in an older thread. Only replies shown on screen in a visible tab are marked read. Existing messages start as read on upgrade.

In **Settings → Workspace preferences → Send shortcut**, choose Enter or Command/Control + Enter to send in every chat. By default, Main chat uses Command/Control + Enter and private Bot and group chats use Enter. Shift + Enter starts a new line. Enter still selects a highlighted project or Bot before sending. The setting applies to this browser profile at this workspace address.

Use **Copy message as Markdown** beside a message to copy its complete source text, including folded sections, code and tables. This copies only the selected question or reply. It does not include timestamps, controls or attached files.

Use the chain icon beside a message to **Copy message link**. Open it at the same local workspace address to jump back, even to an earlier page. A question and its reply have separate links. Links contain identifiers only. They do not publish messages or grant access.

Choose **Reply** in Main chat or paste a local message link into any chat to preview the source. Select the preview to return to the original. Removing the preview removes only the reply target or the first linked address, keeping your other text. Pasted links send the address as typed, without adding the excerpt. The preview only looks up the first local message link and leaves read receipts unchanged.

Choose **Bookmark message** beside a question or reply to keep its place. Open **Bookmarked messages** in the sidebar to review saved sources across chats, newest bookmark first. Select one to return to the original, or use the filled bookmark to remove it. Browsing this list leaves unread reminders alone. Like pinned chats, these references stay in the local browser profile for this workspace address. No message text is stored in bookmarks.

Use **Mark as unread** below a Bot or group reply to set it aside. The blue dot stays even after a reload or when another window shows the reply. Open the marked conversation from the sidebar to jump to that reply and clear its reminder once visible, or choose **Mark reply as read** underneath it.

Enter just a name to create a general assistant with the Main Bot executor and a separate folder. Templates can select a different executor. Configure working folders and automatic routing explicitly.

Turn on **Volunteer based on role and group context** in a Bot's advanced settings to let it offer read-only help even without a matching keyword. After mentions, follow-ups and keywords, Main Bot may assess the new message against eligible roles, the shared task record and up to two recent turns in this topic. This uses Main Bot’s model quota. An explicit assignment can also go through ordinary routing when configured. A clear match starts one read-only task. Unclear scope prompts a question. Simple acknowledgements skip the model, and an unverifiable match starts no task. The choice is off by default. No background polling or response to other Bots is involved.

In Bot advanced settings, optionally enter group keywords or allow follow-ups. Both are off by default and apply only to new user messages in groups the Bot belongs to. A leading @ wins. A request starting with “continue” or “follow up” can go to the previous successful owner. Otherwise a single case-insensitive keyword match can volunteer. These two paths are read-only. Multiple matches ask you to choose. Busy topics and exhausted budgets skip voluntary work. If no one matches, existing automatic assignment still applies when available. The reason appears in the topic.

Use New group beside Recent chats to name a group and choose its Bots. Start separate conversations in the same group. Leading @Name directs one request to a member, including a mention-only Bot. Without @, Main Bot can coordinate only members who allow automatic assignment. It receives up to two recent turns from this conversation since the last group edit. You can still read older messages. Editing membership does not reassign accepted work or grant new folder access. Group results stay in their original conversation, with assignment details available under My assignments.

Open Conversation details from the chat toolbar. Recent activity links to messages, runs and assignments. Library shows recent deliveries and up to 100 recorded files from this conversation, linked to their source runs. It does not search folders or check whether files still exist. Use Members to open a private chat or edit a group, and Bot settings to inspect the current Bot. The panel becomes a drawer on smaller screens.

In **Library**, search by file name, recorded path or a phrase in a recent delivery. Select a file to see its source run or a matching delivery to return to the message. Press Escape in the search box to clear the filter. The filter uses the records already loaded and leaves file contents untouched.

Select the search icon beside a text file in **Library** or in a Main chat reply to open **Find in file**. It reads just the selected file from an enabled project. Search for literal text, use Enter and Shift+Enter to cycle through matches, and press Escape to return. Reopen to see later edits. Supported files are UTF-8 Markdown, TXT, LOG, CSV, TSV, JSON, YAML and XML up to 512 KiB. Select the file name in a reply to open it in the original app.

In Bot settings → Skills, add a preset or write a reusable set of instructions for that Bot. Only enabled skills go to its executor. The Main Bot also uses its skills for replies. Each Bot supports eight skills and up to 4,000 enabled instruction characters. Editing skills preserves visible history and starts a fresh CLI thread for the next run. Skills grant no permissions.

In **Skills → Skill history**, select an earlier version and skill. Compare its instructions with the destination, then choose **Restore in editor**. Save settings to apply. Replacing a skill keeps its current switch. A removed skill can return as a disabled copy. Restoring over a shared link makes a private copy, leaving the library and other Bots alone. To undo, reopen history and restore the version you replaced. Each Bot keeps its last 20 nonempty skill sets locally, including removed skills and changes from the library. Recording starts with the first change after upgrading.

Bot settings → Tools and permissions can force read-only access, including in separate folders. Codex lets you disable the Continuum batch reader, managed checks or previously authorized desktop checks. Its native sandboxed commands remain available. Claude Code can turn off search, all file tools or preset sandbox tests. Limits do not grant new access. They apply to new runs and retries, including accepted work. Required checks cannot pass by disabling them. A running process is not stopped by changing a setting.

In **Connectors**, each Bot accepts only subscriptions assigned to it by default. Choose **Only selected repositories** to limit these to existing GitHub or GitLab connections. Select none to block all. This also blocks queued work. Events skipped during a sync are not replayed. Enable **Recent events** separately per repository. Mention a path like `owner/repo` in main or private chat to include up to three locally synced event types, issue references and dates. No issue body or credentials are included in this lookup. Disconnecting a repository removes explicit Bot grants. Chat history remains available.

Under **Settings → Bot library**, create a shared skill. In a Bot’s **Skills**, link it and choose whether to enable it. Editing the library updates all linked Bots. Deleting a skill unlinks it everywhere. Choose **Make a private copy** in the Bot before editing independently. Shared and private skills count toward the same limits.

In **Settings → Bot library → Tool extensions**, register a named Codex tool with a brief usage description. In **Tools and permissions**, review the definition and grant it separately to each Bot (up to eight per Bot). Tools are off by default. For example, register `read_guides` with `README.md` and `docs/guide.md` on separate lines. A file lookup reads short excerpts from up to eight relative paths in the primary working directory, optionally searching for literal text. It requires batch reading. A fixed check such as `pnpm test` runs trusted code with the existing managed check sandbox and writable folder access. Use simple space-separated arguments without shell syntax or credentials. No desktop grant is requested. Both kinds require the corresponding host tool on that run. Claude Code retains saved grants but does not run these extensions.

To revoke access during a run, open the tool in the library and revoke a specific Bot. Changing or deleting a definition revokes all grants to that tool. Revocation blocks subsequent extension calls and does not terminate running processes, change native CLI permissions or disable separately available general-purpose tools.
