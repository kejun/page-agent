# Side panel and content script smoke test

The test loads the compiled side panel and the compiled content script over loopback HTTP in a new headless Chromium profile. Three local pages contain distinct links. The test runs their normal UI and DOM code. Test doubles supply Chrome runtime messaging, storage, tabs and windows. The Jev API request is intercepted and answered locally with a deterministic fixture. Other off-machine HTTP requests are blocked.

This verifies the compiled interaction logic in Chromium. It does not validate extension installation, permissions, the MV3 service worker, isolated-world behavior, Chrome's actual sender identity, network transport, model quality or real sites. The harness never loads an extension, touches a user profile or asks for a credential.

## Run

Build the extension with `PAGE_AGENT_STANDALONE=1 npm run build:ext` from the checked-out Page Agent root. From this test folder, use Node 24 and a resolvable Playwright package (tested with 1.62.1). The executable defaults to `/usr/bin/chromium`. Pass the compiled output directory as the first argument if the checkout is elsewhere.

```sh
CHROMIUM_PATH=/usr/bin/chromium node smoke.mjs ../../packages/extension/.output/chrome-mv3
```

An optional `SCREENSHOT=1` captures the home screen, tab results, link review and settings in local PNG files. `PREPARE=1` checks content-script behavior and panel startup without running the UI flow. Use the default mode for the full test. A failed assertion or unexpected page exception exits nonzero.

## Current tab and model responses

From the repository root, run `node scripts/bench-extension/current-tab.mjs all` after building. Replace `all` with a case name to run it alone. An optional second argument selects a compiled output directory from the same source revision.

This harness runs the compiled background, panel and page scripts in separate local Chromium documents. It simulates Chrome messaging, injection and chat responses. Each outgoing model request must contain the extension system prompt with the Chinese language setting applied and a single `AgentOutput` schema requiring only `action`. The pinned-tab case checks that custom instructions appear separately in the user message. The fixtures exercise responses with and without the optional reflection fields.

The nineteen cases cover current and pinned tabs, a missing receiver, reconnection, unchanged waits, missing actions, numeric strings, malformed JSON, unsupported claims, fabricated quotes, hover, clipboard review, navigation, stale indexes and dialog results.

- `route` changes the live document URL with `replaceState` while the simulated browser continues to report the original route. The current tab row and document header must agree. One click and two model decisions complete the task.
- `route-race` changes the URL after the model decides, immediately before the message reaches the content script. The first request must cause zero clicks. A new decision using the new observation clicks once.
- `invalid` changes the visible text between invalid proposals. Two requests must exhaust the recovery budget without clicking.
- `recover` sends one invalid index, renumbers the real controls and checks that the next observation supplies the current indexes. The corrected action must click once.

- `scroll` reads a value below the fold in a dialog. The page reports zero pages below. One indexed scroll with `num_pages: 0` and `pixels: 178` must move the pane exactly 178 CSS pixels, leave the document stationary and reveal the value without clicking Details or Copy.
- `save` submits a successful completion containing a verbatim failure message. Both the panel and the saved session must reject that success claim.
- `cycle` toggles a control from A to B and back to A. The mock message bridge renumbers controls on every observation and translates indices back for the compiled content script. The third toggle must be blocked before dispatch. The next model request must include a repeat warning so the fixture can select a different control and finish.

The clipboard is mocked. The test checks that synthetic button clicks cannot initiate a read and that the preview is absent from subsequent requests, stored settings and IndexedDB session history. It counts model requests, observations, injections and actual button clicks on the fixture. Scripted replies test the extension's behavior for each decision. They cannot measure whether a live model will choose those actions.

## Chat and history

From the repository root, run `node scripts/bench-extension/messages.mjs`. The compiled side panel runs at 320 px with simulated Chrome APIs and a local model response. The test selects and clears a tab, renders Markdown in a request and answer, checks line spacing at 14 and 18 px, reloads the saved setting, then checks the history view. It checks wrapping of long URLs, code and table cells and rejects unexpected network requests.

## Visibility, hover and scrolling

From the repository root, run `node scripts/bench-extension/interaction.mjs`. The script loads the compiled content script in an isolated Chromium world and uses a local page with a nested scroll pane. Both click modes cover hidden and clipped content, transparent ancestors, a JavaScript reveal, pure CSS hover with a real pointer control, focus changes, overlays and replaced elements. Verification checks actual DOM callbacks, scroll offsets and the absence of unintended clicks. Chrome messaging is simulated.

## What passes through the compiled code

- Content targets are found by visible label. Fixtures cover duplicates, hidden links, URL and deadline mismatches, a changed destination, a missing preview and a reused confirmation.
- The initial toolbar floats at the top right. Shortcuts preserve a manual tab selection. The harness checks draft retention, a language change, Jev opt-out and key removal, including a simulated second window revoking the credential.
- The test uses **Current tab** in the main chat box to select two of three pages and sends `Find “Pricing”`. Jev acceleration defaults on. Without a key, one target matches locally and one remains unresolved. Saving a synthetic key in **Settings** makes no model request. A fresh selection and the same instruction send only the unresolved page's candidate labels and the goal to a local stub. The fixture responds with the Costs label. The test verifies that the key appears only in the dedicated extension setting, stays out of page messages and chat settings, and never appears in visible results.
- The user reviews both destination URLs before selecting one. Only that link opens in a new tab. The test then changes a second preview's destination and expects verification to fail before creating a tab.
- A UI test toggles the experimental fast-click setting and checks the saved value in mock storage. A separate content-script test dispatches a synthetic PAGE_CONTROL command with fast mode enabled, using the real extracted DOM indices. It checks text entry, a delayed form update, a covered control, a hover-triggered overlay and a detached button. These checks do not test the background transport or a live agent.

All timings in screenshots include local stubs. They are not provider or application benchmarks.

## Paired single-click benchmark

Run separately with Node 24 and Playwright. This uses only `click-benchmark.mjs`, `mock.mjs`, and an existing build. The page and all requests are local Playwright fixtures. The existing recorded run in `click-results.json` contains the SHA-256 of the tested content bundle, environment versions, per-call times, indices, counter checks and paired summaries.

```sh
node click-benchmark.mjs ../../packages/extension/.output/chrome-mv3 click-rerun.json
```

One warm page contains a button and an output. The button synchronously sets `aria-busy`, then updates the output and clears busy after a programmed 110 ms. Both modes execute the compiled content-script handler for `PAGE_CONTROL / click_element`. They use the same button index, measured with `performance.now()` inside Chromium. Each mode gets one excluded warm-up. Order alternates over ten pairs. Every operation must issue exactly one click, yield exactly one expected update and finish with busy cleared, or the run fails.

| Duration from local dispatch | Normal p50 |  Fast p50 |
| ---------------------------- | ---------: | --------: |
| Until the DOM update         |  511.85 ms | 110.90 ms |
| Until the handler replies    |  601.70 ms | 191.45 ms |

All 20 measured calls passed. For the full handler response, the median within-pair ratio of normal time to fast time was 3.14x and the median within-pair saving was 410.25 ms. Each p50 averages the fifth and sixth sorted observations. Dispatch-to-click timing is included only as a diagnostic. It excludes the update itself and can approach the browser clock resolution.

This is a content-handler microbenchmark with mocked message delivery. It excludes DOM indexing, real extension IPC, side-panel and remote-controller waits (including any one-second wait), core-loop waits, inference and actual site latency. It does not establish an end-to-end speedup or readiness on slower applications.
