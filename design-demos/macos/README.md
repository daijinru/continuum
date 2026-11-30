# macOS interaction design review

**English** | [简体中文](README.zh-CN.md)

The team selected **A, the graphite conversation workspace**. These original Chinese prototypes are available offline. Open `dir-a.html` and use the top navigation to switch among the three designs. All use the same labeled sample data. They do not read a database, create assignments, or make network requests. Following a source link leaves the preview. [Issue #3](https://github.com/daijinru/continuum/issues/3) · [Approved direction](direction-approved.md)

| Direction | Main interaction | Tradeoff |
| --- | --- | --- |
| A · Conversation workspace | A narrow source rail, one stream, and a fixed composer. Reply beneath a result without selecting an assignment first. | Fits a single conversation. Long reports need excerpts. [Prototype](dir-a.html) · [Desktop](a-desktop.png) · [Mobile](a-mobile.png) |
| B · Delivery reader | An index sits beside the delivery. Selecting the meeting reminder changes what you read. The composer still goes to main chat until you explicitly reply. | Easier batch reading, with initial attention on results. [Prototype](dir-b.html) · [Desktop](b-desktop.png) · [Mobile](b-mobile.png) |
| C · Quick panel | Input comes first. Compact rows expand on demand. ⌘K focuses, ⌘↵ sends, Esc closes the dialog. | Short commands are fast. Reading a long report takes another action. [Prototype](dir-c.html) · [Desktop](c-desktop.png) · [Mobile](c-mobile.png) |

Try asking for progress, opening a result, replying “focus more on offline tools,” and sending a new assignment without a quote. Compare how easily you can identify the reply target and how often you need to switch views.

## Design rationale

The review used the web modules, direction exploration, and screenshot iteration process from [Huashu Design 3.5.0](https://github.com/alchaincyf/huashu-design/tree/59065698ad63f87ea1532c126c87f488d4f93fd6). All designs target 1440 × 900 and 375 × 812, with system fonts, at least 14 px body type, light/dark palettes, and visible keyboard focus. Each starts with one conversation and several assignments.

Other candidates included Finder-style columns, a calendar-first view, and a menu-bar popover. The first added levels, the second overemphasized scheduling, and the third constrained long-form reading. References included the row/detail hierarchy of `native-polish`, the reading order of `editorial-reader`, and keyboard controls from `command-palette`.

All directions retain the Continuum name and loop symbol. The sample describes LosslessCut’s documented ability to rough-cut media without re-encoding. Its icon identifies the source. The example makes no claim about a particular day’s Trending list. [LosslessCut README](https://github.com/mifi/lossless-cut#readme) · [Project icon](https://github.com/mifi/lossless-cut/blob/master/src/renderer/src/icon.svg)

## Iteration notes

- Comparing desktop and narrow captures revealed excess space below short content, formulaic recommendation copy, and a sample-data label hidden on mobile.
- A and B were made tighter and C was sized to its content. Specific tool uses, direct links, and source icons replaced abstract descriptions. The mobile label stays visible, source text wraps, ⌘K focuses input, and native dialogs handle Esc.
- The second Chrome pass checked two viewports for all three directions. There was no horizontal overflow or page error. Asking for progress, opening and closing details, replying to a result, and entering a new assignment worked. The prototypes never send system notifications or modify production assignments.
