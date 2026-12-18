# One-instruction workflow check

This offline Chromium test exercises the **built** side panel and content scripts. It types Chinese requests into the standard chat composer and counts intercepted model requests. The browser automation uses a fresh profile. It loads no extension, contacts no provider, and needs no credentials.

## Run

Use Node 24, npm 11, an installed Chromium executable and a locally resolvable Playwright package. The recorded environment used Playwright 1.62.1. From a clean repository root, run the following in a POSIX shell.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
CHROMIUM_PATH=/usr/bin/chromium node scripts/bench-workflow/workflow.mjs
```

If Playwright is unavailable, install it in a separate temporary directory with `npm install --prefix "$TEMP_DIR" --no-save --package-lock=false playwright@1.62.1` and set `NODE_PATH="$TEMP_DIR/node_modules"` when running the script. Optionally specify a different compiled MV3 directory as the first argument. Set `SCREENSHOT_DIR` to capture the panel after each trial. The script exits nonzero if any assertion fails.

## Choosing sources

The composer starts on **Current tab**. The first trial sends an “all tabs” instruction with no selection and checks that the panel prompts for a selection without losing the draft. The test then clicks **Current tab**, selects Alpha, Beta and Gamma, clicks **Done** and resends. Each fresh submission selects those three tabs again. **Run again** restores the previous selection.

The first completed trial checks the default 14 px font on the request and all three excerpts. Every trial checks that expanding **Run details** keeps the message stream within the panel width.

## Expected model requests

The first prompt is `在所有标签页依次打开「Pricing」，再展开「FAQ」，然后读取「Monthly」`. The second is `在所有标签页帮我查查月费到底是多少`. The third rephrases the second as `在所有标签页每月收费多少`. The test configures a synthetic chat provider and TypeSafe key in **Settings** before sending any prompt. It verifies that **Jev acceleration** is on by default, that reopening Settings preserves the key and that only `chrome.storage.local.jevSettings.apiKey` stores it. The harness rejects copies in other extension settings, localStorage or sessionStorage.

Matching previous tasks with Jev is a separate opt-in. Just before sending the second prompt, the test verifies that **Settings → Match saved tasks with Jev** is unchecked, then checks it. This allows the extension to send the new goal and eligible past goal text to Jev. For both paraphrase trials, the mock picks the previous goal `帮我查查月费到底是多少` with probability 0.96 and assigns 0.04 to `none`. The plan replay and repeated paraphrase use **Run again** with an empty composer. The other trials submit the instruction after selecting the three source tabs. Each trial checks the request above the visible results with **Run details** collapsed, then expands that section to verify request counts. Both paraphrase trials must show **Jev plan match** in the expanded details. The **Reused** counter measures validated control hints. It reads 1 when the local replay reuses the Costs match and 0 on the other trials, including saved-plan matches.

| Scenario          | Prompt | Planner requests | Jev requests | Expected behavior                                                                               |
| ----------------- | ------ | ---------------: | -----------: | ----------------------------------------------------------------------------------------------- |
| Local             | First  |                0 |            1 | Two Pricing labels match exactly. The remaining Costs label is resolved by Jev.                 |
| Replay            | First  |                0 |            0 | Revalidate the Costs link and read updated prices on all three sites.                           |
| Changed link      | First  |                0 |            1 | The former Costs link changes to Rates at a different URL. Re-resolve its target.               |
| Planned           | Second |                1 |            0 | A single planner response produces the shared plan. All three labels now match Pricing exactly. |
| Plan replay       | Second |                0 |            0 | Execute the remembered plan on fresh pages without another planner request.                     |
| Paraphrase        | Third  |                0 |            1 | Reuse the planner's successful plan after a Jev match.                                          |
| Paraphrase repeat | Third  |                0 |            1 | Check the semantic match again and read fresh prices.                                           |

The synthetic window starts with three original tabs. All three destination navigations must overlap before **any** destination can load. Each must open in a background tab and leave its source intact. Every destination contains a closed native details element. Expansion must precede reading. Each site shows a different price on every run. The harness checks all returned prices, the link destinations, and the model counts displayed in the panel. Generated tabs remain in the simulated window throughout the trials, so a run that accidentally reads a previous result fails.

## Boundaries

Playwright intercepts all browser requests. Fixture sites and the extension assets are served from reserved test origins. The Chrome API, tab events, Jev and chat completions are test doubles. The planner reply is a fixed three-step plan. The result tests orchestration, target checks, replay and call counts under these inputs. It cannot establish how often an online model chooses the right action, provider latency, policy behavior in an installed MV3 extension, or performance on live sites. Do not interpret screenshot timings as a production benchmark.
