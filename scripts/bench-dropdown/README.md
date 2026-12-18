# Dropdown activation checks

This offline harness compares a Chromium pointer click on the visible label with Page Agent's normal and fast indexed clicks. It loads React 18 and real Ant Design components in a disposable Chromium profile. The built extension content script runs in an isolated JavaScript world with a mock Chrome messaging API, so it shares the page DOM but cannot inspect React's private properties. The harness uses Playwright's CDP session only to create and drive that test world. It does not install an extension, attach to an existing browser, contact a model or change extension permissions.

## Run

From the repository root with Node 24, npm 11 and a local Chromium executable, use the following POSIX commands. The fixture packages stay outside the project.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
TEST_DEPS="$(mktemp -d)"
npm install --prefix "$TEST_DEPS" --no-save --package-lock=false --ignore-scripts \
  react@18.3.1 react-dom@18.3.1 antd@5.27.6 dayjs@1.11.23 moment@2.30.1 playwright@1.62.1
export DROPDOWN_DEPS="$TEST_DEPS/node_modules"
export NODE_PATH="$DROPDOWN_DEPS"
CHROMIUM_PATH=/usr/bin/chromium node scripts/bench-dropdown/dropdown.mjs
```

To exercise another version, change the Ant Design dependency to `antd@4.24.16` or `antd@6.7.4`. Keep the React version fixed. Version 4 uses Moment and the bundled stylesheet. Versions 5 and 6 use Day.js and their own runtime styling.

Supply a compiled MV3 folder as the first argument to compare builds. Use `BASELINE=1` only with a previous build that lacks dialog reporting. This skips the new status-message checks while retaining the click count, callback and overlay checks. For a focused trace, run `CASE=short TRACE=1 node scripts/bench-dropdown/dropdown.mjs`. The trace shows the simplified DOM, chosen index and captured click targets. The process exits nonzero on any failure.

## Acceptance criteria

Every positive trial must dispatch exactly one click per requested row, invoke the callback for Beta exactly once and leave the expected overlay visible. For Modal cases the extension must also report a newly visible dialog and the next page observation must include the dialog text. A Popover must not be reported as a dialog. The harness runs trials sequentially to keep focus transitions in another page from dismissing the menu under test.

| Case        | Component                                             | Expected behavior                                                                      |
| ----------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| search      | Searchable Select clearing results on blur            | The selection callback opens a Modal even when blur would remove the row.              |
| plain       | Non-searchable Select                                 | The indexed combobox opens the list. Selecting the visible option opens a Modal.       |
| menu        | Dropdown with a three-level label                     | A menu-level handler opens a Modal.                                                    |
| short label | Dropdown with a narrow clickable span in a 300 px row | The inner handler opens a Modal. The test checks that the row center misses the label. |
| popover     | Dropdown with a click-triggered Popover on the label  | The Popover opens. The surrounding dropdown stays mounted.                             |
| submenu     | Dropdown with a second menu                           | The submenu appears, then Inspect opens a Modal.                                       |
| disabled    | Disabled menu item                                    | The agent rejects the click without dispatching it.                                    |
| replaced    | Menu rerendered after indexing                        | The agent rejects the stale item without activating its replacement.                   |

The last two cases check agent refusal only. The fixtures isolate click targeting from model planning and from site-specific behavior.

## Why the click point matters

In the short-label case the observed tree in Chrome's isolated world exposes a single indexed `li[role=menuitem]`. The row spans the panel, but the callback lives on a narrow nested span. A click at the geometric center hits padding in its outer wrapper. Bubbling goes up to the row and never down into the label. The original agent reported that it clicked the item even though no dialog opened.

For a single visible label, the controller uses the text range to pick a point inside the row and checks the browser's actual hit target. It rechecks the row identity and hit after hover and before activation. An independent button, a covered point, a disabled option or a recycled row can stop the attempt. The controller issues at most one click and respects a cancelled mousedown so portal options can keep the combobox focused. The dialog check compares visible elements over the existing click interval. A dialog that appears later still needs verification in the next page state.
