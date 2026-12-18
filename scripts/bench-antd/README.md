# Ant Design click compatibility

[Target resolution](resolution-results.csv) · [Ant Design results](native-results.csv) · [Original baseline](results.csv) · [Targeting checks for disabled and replaced dropdown rows](../bench-dropdown/README.md)

This benchmark runs the built Chrome extension content script against real Ant Design components in headless Chromium. It tests the execution layer given a known target. A group of components can share one scenario, and different targets in the same widget count as separate scenarios. Compare individual rows before interpreting a percentage as a property of a component.

## Multi-part labels, nested controls and text entry

The tested content script has SHA-256 `f4a4e3ef574466914829cc1d538d953fdce562d9fd9c2c6fbb3ad08354bbb036`. The [targeting fixture](resolution.mjs) is independent of any component library. It checks 28 scenarios in normal and fast mode with the task mask on and off. All [112 checks](resolution-results.csv) passed in Chromium 155.0.8059.79. The fixture runs the built worker, side panel and isolated content script with simulated extension APIs and real browser mouse events. No model or live account was used.

| Expected outcome | Trials | Required observation                                                                                    |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| local            | 16     | One action on the original option or equivalent child without attaching a debugger                      |
| native           | 40     | Three failed local attempts, a trusted move and one press and release, then exactly one expected effect |
| stopped          | 16     | The original target was replaced or still unreachable after a native move. No press                     |
| aborted          | 8      | An input disappeared or became covered after focus. No text written or second press                     |
| reject           | 12     | Conflicting actions returned live child indexes without pressing                                        |
| blocked          | 20     | No native fallback or activation on an ineligible or unsafe target                                      |

All 64 native requests followed exactly three local failures within one action. The 56 successful activation and text entry trials each produced one effect. The other 56 verified the absence of a selection, button action or text change. An aborted focus may have delivered a press, so its result is marked uncertain. A missing or ambiguous target does not authorize a native press. See the [scope and permission details](../../packages/extension/PRIVACY.md#native-mouse-fallback).

With the unpacked build from the reproduction instructions below, run these checks from the repository root. The report excludes page text, event payloads and field values.

```sh
RESOLUTION=1 MASK=0 node scripts/bench-antd/native.mjs > "$BENCH/mask-off.jsonl"
RESOLUTION=1 MASK=1 node scripts/bench-antd/native.mjs > "$BENCH/mask-on.jsonl"
node scripts/bench-antd/resolution-report.mjs "$BENCH/mask-off.jsonl" "$BENCH/mask-on.jsonl" > "$BENCH/resolution.csv"
```

### Ant Design regression on this build

The three versions below produced the same [325 rows](native-results.csv) as the previous release. All 975 trials were rerun and the generated CSV matched byte for byte. Ordinary and fast clicks each completed 305 of 313 positive paths. All 12 protected paths stayed inert in each mode. The same eight paths per mode still need the alternatives below. All alternatives passed, including the nine separate hover-first trials. Turning off native input prevented all 18 native-dependent paths from completing. The 68 native input and overlay checks and 66 dropdown checks also passed.

## Previous guarded native mouse results

[Extension source](https://github.com/kejun/page-agent/commit/e836a3c8af2b4c277ef116c7cb6c4bca85c0e786) · [Per-path results](native-results.csv) · [Permission and settings](../../packages/extension/PRIVACY.md#native-mouse-fallback)

The release content script SHA-256 was `e92737607a4a543ebab53975aba664a5130e841d64f81c264018f5eddce416ba`. The same React 18.3.1 and Chromium 155.0.8059.79 fixtures as the baseline ran 325 version-specific cases in three modes. Normal and fast refer to click timing. Both can use the fallback.

| Ant Design | Mouse   | Normal before → after | Fast before → after | Protected per mode | Native steps per extension mode |
| ---------- | ------- | --------------------- | ------------------- | ------------------ | ------------------------------- |
| 4.24.16    | 100/100 | 80 → 98               | 83 → 98             | 4/4                | 3                               |
| 5.27.6     | 106/106 | 86 → 103              | 88 → 103            | 4/4                | 3                               |
| 6.7.4      | 107/107 | 86 → 104              | 90 → 104            | 4/4                | 3                               |
| All        | 313/313 | 252 → 305             | 261 → 305           | 12/12              | 9                               |

All previous passes were retained. Of the 305 successful paths in each extension mode, 296 used DOM input alone. These include checkbox and radio selection, table row selection, menu-to-modal workflows, dates, time selection and nested pagination or edit controls. Only 9 paths needed native input. Upload removal and image preview each needed one move, press and release in each version. Clearing a Select needed one native move per version, followed by a fresh observation and one ordinary click. All 18 native steps across the two modes recorded exactly three failed reveals. A separate run of those same 18 paths without the native bridge completed none. The bridge never received a request for the disabled or covered controls.

The unchanged matrix retains eight failed targeting paths per mode. Alternatives were verified separately. These paths are excluded from the improvement count.

| Original path          | Versions | Observed limitation                                 | Verified alternative |
| ---------------------- | -------- | --------------------------------------------------- | -------------------- |
| modal-copy-icon        | 4, 5, 6  | The inner glyph has no index.                       | modal-copy-control   |
| image-preview-mask     | 4, 5     | The inner preview layer has no index.               | image-preview        |
| typography-edit-icon   | 6        | The inner icon has no index.                        | typography-edit      |
| input-number-increment | 5, 6     | Focus alone does not reveal a hit-testable stepper. | input-number-reveal  |

The additional `reveal` suite passed 9/9 with the same three versions and three modes. It hovers the input, takes a new observation and checks for an exact change from 3 to 4. The original 975 trials and the CSV exclude these nine extra trials.

### Native input and overlay checks

The [native fixture](native.mjs) exercises the compiled worker, side panel and isolated content script with simulated Chrome extension APIs. Its debugger adapter delivers real Chromium input only to its own disposable page. It verifies the trusted flag, event counts, activation and cleanup. These 68 checks are separate from the matrix.

- 42 checks cover visible controls, early JS reveals, the three-attempt threshold, disabled fallback, invalid context, navigation, replacement, disabled or covered controls, CSS hover, upload removal and image preview. Only the last two fixtures repeat across all three versions.
- 24 checks use both Select and InputNumber with the runtime mask on and off, in both modes and all versions. After a native move the test waits 300 ms before requesting a fresh index. Reapplying the full mask immediately used to cancel the browser hover. During the handoff, the mask now preserves the stationary pointer position and intercepts input there. It resets on the next action, pointer movement away, tab loss or a 15-second timeout.
- Two additional checks click at the held position with real pointer input. The button did not activate and the mask resumed hit testing. Earlier window capture listeners can still observe the press. The visual mask is not a security boundary.

The separate [dropdown checks](../bench-dropdown/README.md) passed 64 of 66 trials while several suites ran concurrently. On 4.24.16, one fast menu click did not report a new dialog within the observation window and one mouse reference did not observe a Popover. Both had the expected single callback. All 22 trials on that version passed on an isolated rerun. Overlay timing under load remains a source of variation.

Environment policy prevented loading the unpacked extension. Installation, Chrome permission prompts and the browser's actual attachment API still need verification in an unmanaged profile. No model, production page or customer data participated. Counts measure execution with preselected targets. They do not establish model accuracy or end-to-end latency.

## Original baseline

The [tested revision](https://github.com/kejun/page-agent/commit/65452063e9fa4529aae0eb8dfe810b4a5323e6a6) used React 18.3.1 and Chromium 155.0.8059.79. The content script SHA-256 was `1861002f2a8daba54fb166d2123258998be74578c7fbee1f01a8c04a23d1cd12`. Each row in the CSV is one version and scenario, run once in each of three modes. The counts below include individual targets as well as multi-step flows. Each mode column counts successful positive scenarios. The last column counts negative scenarios that stayed inert in all three modes.

| Ant Design | Export names | Positive | Mouse | Normal | Fast | Protected |
| ---------- | ------------ | -------- | ----- | ------ | ---- | --------- |
| 4.24.16    | 65           | 100      | 100   | 80     | 83   | 4         |
| 5.27.6     | 71           | 106      | 106   | 86     | 88   | 4         |
| 6.7.4      | 74           | 107      | 107   | 86     | 90   | 4         |
| All        | 76           | 313      | 313   | 252    | 261  | 12        |

All names among the tested UMD exports are represented except `theme`, `version`, `default` and `unstableSetRender`. The combined export count is deduplicated. It includes composition tests for layout and providers. Rates reflect this specific mixture of tests, including different click surfaces for the same outcome. The three versions together cover 114 distinct scenario IDs in 325 version-specific cases and 975 trials. Fast clicks passed 9 more positive cases, with no lost passes. Of the remaining 52 fast-mode failures, 22 targets lacked an index, 18 were transparent, 10 hit separate nested actions and 2 failed the readiness check.

- Both extension modes opened a Modal from a Dropdown and used its action in all versions. The nested short-label route, both submenu triggers, and modal confirm, cancel and close also passed. A separate check refused disabled and replaced dropdown rows in all 12 extension trials outside this CSV.
- The Dropdown → Modal → Collapse → copy sequence succeeded through the copy control in all six extension runs. Targeting only the nested icon lacked an independent index in all six. In v4 and v5 the inner edit icon worked when its control hit the nested-action guard. In v6 the outer edit button worked, and the page-number link worked when its enclosing list item failed.
- Both extension modes rejected direct clicks on transparent native checkbox and radio inputs. Text labels in groups worked. The table's empty checkbox label and the Transfer checkbox hit a nested-control guard. Blindly clicking a parent would lose this protection.
- Clicking the drawer close button and the explicit actions in messages and notifications worked. The drawer mask, message body and notification body lacked indexes. A missing index applies to the requested surface only.
- In normal mode, all six single-date and range scenarios lost input focus before the next press and failed. Fast mode passed all six. The separate 15-trial [focus experiment](#focus-diagnostic) converted those six failures, the v4 InputNumber step and the v6 TreeSelect expansion into passes. The v6 time confirmation still failed. In v4 and v5 the desired time rows lacked indexes.
- The [input transition](../../packages/page-controller/src/actions.ts) and [nested target guard](../../packages/page-controller/src/dropdown.ts) are the first places to investigate. Preserve the disabled, covered and replaced-target checks when changing either.

## Reproduce

Use Node 24, npm 11 and a local Chromium executable. Keep the fixture dependencies outside the repository. The following commands run from the repository root.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
BENCH="$(mktemp -d)"
export CHROMIUM_PATH=/usr/bin/chromium
for version in 4.24.16 5.27.6 6.7.4; do
  npm install --prefix "$BENCH/$version" --no-save --package-lock=false --ignore-scripts \
    react@18.3.1 react-dom@18.3.1 "antd@$version" dayjs@1.11.23 moment@2.31.0 playwright@1.62.1
  export ANTD_DEPS="$BENCH/$version/node_modules" NODE_PATH="$BENCH/$version/node_modules"
  NATIVE_BRIDGE=cdp TRACE=1 node scripts/bench-antd/matrix.mjs > "$BENCH/$version.jsonl" || echo "Review $version"
done
node scripts/bench-antd/report.mjs "$BENCH"/[456].*.jsonl > "$BENCH/results.csv"
```

For the original DOM-only protocol, omit `NATIVE_BRIDGE=cdp`. For the current protocol that flag enables a test-only adapter. The isolated content script must request recovery itself. The adapter checks the token and revalidates the point before it sends Chromium mouse input. The report adds one column per extension mode showing the native step number and action. An empty cell means no native input. The report rejects mixed protocols, a native request on a protected trial, a failure count other than three and unexpected mouse event sequences.

With `ANTD_DEPS` and `NODE_PATH` set for each version, run these additional checks separately. Use the first command on version 5 and the second on versions 4 and 6. Run the DOM comparison, the additional stepper path and both mask settings on all versions. Run the final interruption check once.

```sh
node scripts/bench-antd/native.mjs
CASE='^(upload|image)$' node scripts/bench-antd/native.mjs
CASE='^(select-clear|image-preview|upload-remove)$' MODES=normal,fast node scripts/bench-antd/matrix.mjs
SUITES=reveal NATIVE_BRIDGE=cdp node scripts/bench-antd/matrix.mjs
for enabled in 0 1; do
  MASK="$enabled" CASE='^(select-clear|input-number-reveal)$' node scripts/bench-antd/native.mjs
done
MASK=1 MASK_INTERRUPT=1 node scripts/bench-antd/native.mjs
```

The runner exits nonzero for any failed trial, including known gaps. Diagnostic output and version info go to stderr. JSONL on stdout contains the result for each attempt. The report rejects duplicate or unpaired runs, fixture exceptions, experiments and failed mouse references. Check the version totals to detect truncated suites. The CSV omits HTML, observed page text and event payloads.

Pass an unpacked extension directory as the first argument to test another build. Use a regular expression in `CASE` to select scenarios, comma-separated module names in `SUITES`, or a subset of `MODES=pointer,normal,fast`. For example, with the dependencies set for a single version:

```sh
CASE='^(dropdown-modal|dropdown-nested-action|modal-copy-.*)$' TRACE=1 node scripts/bench-antd/matrix.mjs
for caseName in disabled replaced; do
  CASE="$caseName" DROPDOWN_DEPS="$ANTD_DEPS" node scripts/bench-dropdown/dropdown.mjs
done
```

## What is measured

- Each trial starts with a new document at a locally intercepted test URL, a 1100 × 820 viewport and bundled React/Ant Design assets. External requests are blocked. Components keep their default motion. The harness waits for stable geometry and hit testing, then checks callbacks or visible state with a bounded wait. A successful API response alone never passes a positive trial.
- The mouse uses Chromium pointer input. The normal and fast paths use the same compiled content script and a mock Chrome message bridge in a separate JavaScript world. The fast flag changes click timing. It has no effect on hover. Each step requests a fresh observation and supplies its snapshot token with the action.
- For deterministic targeting, a test-only observer temporarily records the controller's element-to-index mappings during observation. It restores the map method before activation. An index must exist in both the controller response and the formatted observation. The script never creates indexes, directly clicks the DOM, or guesses a nearby index. Explicit `via` fields describe a specific proxy, such as an indexed menu item around a short label. When a wrapper and icon have separate cases, missing an icon index is a failure for that path even if its wrapper succeeds.
- Positive cases check a precise sequence of component events, a DOM assertion, or both. A label can produce two browser click events and only one selection change. The callback contract is what matters. Negative cases require no business activation. Both extension modes must also omit or reject the target and dispatch no press or click to it. Loading and disabled buttons, a blocking Spin and a modal covering a button are counted separately.
- The copy scenarios check a fake clipboard sink for a specific sample string and one copy callback. No clipboard permission is exercised. The upload test only removes an in-memory item. Layout and provider scenarios exercise actions inside those containers. Avatar and Badge actions use explicit button semantics. Hover-only checks are included in the interaction totals.
- These fixtures isolate component compatibility from model planning, index selection by a model, Jev, workflow replay, browser permissions, the side panel and site-specific behavior. They do not cover drag gestures, native dialogs, keyboard-only flows, every component prop, custom CSS or every browser/React combination. No live service or credential is needed.

## Reading the CSV

| Outcome                                 | Meaning                                                                                                              |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| pass                                    | The expected interaction completed.                                                                                  |
| inert                                   | The protected action did not fire. Extension rows distinguish missing indexes from an explicit refusal.              |
| unindexed                               | The requested element had no usable index in that observation. A different surface of the same component may work.   |
| not-ready                               | A required target failed the geometry or hit-test precondition within the wait. No click was attempted on that step. |
| transparent                             | The hit target or an ancestor stayed transparent.                                                                    |
| nested-control                          | The hit landed on a different actionable descendant.                                                                 |
| not-visible                             | An indexed target was no longer visible by the time the controller checked it.                                       |
| no-effect / wrong-result / extra-events | Dispatch did not produce the required outcome or event count.                                                        |

## Focus diagnostic

The optional probe suppresses explicit calls to `blur()` on the currently focused input **only in the disposable extension world**. It does not affect the application world or the extension build. It records a cumulative `held` count on dispatched actions. Its rows carry an experiment marker and are excluded from reporting. This is a causal check for premature focus loss. Suppressing blur globally in production could prevent validation or keep unrelated popups open.

```sh
CASE='^(input-number-increment|date-picker-day|date-picker-range|tree-select-leaf|time-picker-confirm)$' \
  MODES=normal HOLD_INPUT_BLUR=1 TRACE=1 node scripts/bench-antd/matrix.mjs
```
