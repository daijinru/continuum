# Approved direction A · Graphite conversation workspace

**English** | [简体中文](direction-approved.zh-CN.md)

The user preferred direction A and asked for a restrained native macOS palette. The selected design uses a narrow sidebar, a single stream, and a fixed composer. System typography, weight, spacing, and dividers set the hierarchy. Both themes use neutral surfaces. Text, icons, link underlines, and focus rings convey meaning. B and C remain archived alternatives.

The running interface was captured with sample data. [Light](workbench-desktop.png) · [Dark](workbench-dark.png) · [375 px mobile](workbench-mobile.png)

The first implementation pass checked reply targets and kept long lists clear of the composer. Reviewing the narrow layout led to removing the textarea resize handle and slightly widening the desktop reading area. The second pass checked system theme changes and ⌘K during a progress query. The composer remained focusable, read-only when appropriate, and retained the draft.

Completed reports in chat have a file-check icon and a left rule. Long reports show files that can be opened or previewed in the run's project alongside the excerpt. Filenames mentioned only as evidence, such as logs on another machine, remain readable in the full report. Acknowledgements use tighter spacing.

A circled exclamation mark identifies requests awaiting a decision in the conversation, the toolbar and the inbox. The grouped approval row links directly to the next request. After the last decision it becomes a quieter history row that can still be expanded.

Compact assignment rows show the title, status and update time. Pending decisions take precedence over the last run status. Switch to Detailed view for the model, reasoning effort, token usage and elapsed time.

Assignment controls and tabs precede the description. The overview shows short Markdown directly and folds long requests behind a keyboard-accessible summary. Subscription instructions and the source issue are displayed separately. External image links open the original attachment.

Settings uses the same three groups in the page, desktop directory and mobile picker. Section headings share a text baseline. A circled exclamation and a stronger label mark states that need attention, while routine status stays muted.
