# One instruction across tabs

Open the Page Agent side panel, type a request and press **Enter**. Use **Shift+Enter** for a new line. The same box handles ordinary chat and short page tasks. For supported tasks, Page Agent runs the pages concurrently, follows each page’s steps in order and shows a result for each page. No site integration or local daemon is required. The extension now requests Chrome’s `debugger` permission for [native mouse fallback](#native-mouse-fallback).

**Current tab** is the default. Ordinary chat starts with the active page and can follow new tabs opened by the task or its pages. To use pages that were already open, click **Current tab**, select the pages and click **Done**. You can also give starting URLs directly in the request.

## Try it without a model key

Use a separate Chrome profile and public pages. This extension inherits all-sites access from Page Agent. Build with Node 24 and npm 11, or unpack the standalone ZIP.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
```

In `chrome://extensions`, enable Developer mode and load the extracted folder containing `manifest.json` or `packages/extension/.output/chrome-mv3`. Reload existing web pages. The standalone build is called **Page Agent** and has a separate extension ID. The upstream MCP launcher targets the store ID.

Open the [Python 3.12 docs](https://docs.python.org/3.12/) and [Python 3.13 docs](https://docs.python.org/3.13/) in two unpinned tabs in the same window. Click **Current tab**, select both pages, click **Done** and send `Read "Python"`. Check the highlighted excerpts. Use the arrow beside a result to inspect the page.

You can also supply 2–4 starting URLs in the request. Keep **Current tab** selected and send this from an unpinned web tab or a standard Chrome new tab.

```text
Open https://docs.python.org/3.12/ and https://docs.python.org/3.13/, then open "Tutorial", then read "Using the Python Interpreter"
```

Expect four background tabs, one homepage and one tutorial per version. This example depends on the English link and heading remaining available.

## If chat cannot read the current tab

On an already open web page, chat can reconnect once if the content script is missing after an extension update. If the page is still unreadable, check Chrome’s site access and save any pending edits before reloading the tab. Chat stops after three consecutive waits with no observable page change. If a slow page is still loading, let it finish and check what has already happened before starting a new task.

A model retry in History means another request for the same decision. If the model returns an invalid action, validation prevents that action from reaching the page. A built-in click with an explicit index such as `{"index":"2"}` is normalized locally to `{"index":2}`. Malformed JSON is rejected.

## When a step makes no progress

For a same-origin route change in the current tab, the extension uses the top frame's latest URL and title when the browser's tab metadata lags behind. Each decision is tied to the observed document, URL and control map. If the page changes before the content script receives the action, the extension skips it and observes again. An invalid control number is reported separately. The next observation provides the current indexes on small pages. Two rejected proposals for changed pages or invalid indexes without an intervening DOM dispatch stop the run, even if unrelated text changes.

The [default chat instructions](../packages/extension/src/agent/system_prompt.md) prioritize direct reading and safe alternatives. An ordinary step can return just one action without repeating the task or its history. Each chat decision still uses the configured model. The separate page-task planner and Jev matching path are unchanged.

Chat compares the current tab, URL, controls, visible text and scroll state with recent DOM actions. A changed index alone does not mean the page advanced. If the model returns to the same panel and tries the same action on the same control, the extension can block it **before** sending it to the page. The next decision can choose a different control or scroll the panel. Two blocked attempts with the page still unchanged stop the run. If a click reply is lost, check the site before trying again, especially for a submission. A changed page or a different control can evade duplicate detection.

## Interacting with a panel

A scrollable dialog has its own index and remaining distances. The page itself may have no more space below. For example, ask **Scroll inside the open dialog until the next step is visible and read its heading**. The agent can scroll by the remaining CSS pixels. Items are reindexed after every observation.

Both click modes verify visibility, disabled state and the actual pointer target. Prefer the named control over its decorative icon. An input over a visible checkbox or radio marker can receive the click when its label and hit point agree. A menu can keep focus until the next press, so moving to an option does not prematurely dismiss the popup.

## Native mouse fallback

**Settings → Advanced → Native mouse fallback** defaults to on. Save to apply a change. Chrome may ask you to accept the debugger permission after updating. Reload the extension and refresh pages opened with the old version. Chrome can display a debugging banner while the fallback runs. Disabling the setting prevents new attachments and leaves the manifest permission in place.

The controller can treat several lines of text as one option when they belong to the same action. It checks the visible parts of the label and can target a unique equivalent child of a wrapper. An independent child action needs its own index. When possible the failure message lists the current candidate indexes. Read the new observation and choose by name.

Visible controls take the ordinary DOM path immediately. If a particular label or child is temporarily transparent or ignores pointer events, the controller makes up to **three local attempts within the same action**. Each attempt uses a synthetic hover and rechecks the original target before any press. This costs no additional model calls. A `data-hover-reveals` hint identifies a trigger such as a numeric input with a hidden stepper. Hover once and use the fresh index of the revealed button. Controls marked `data-hover-only` can be handled within the click itself.

After three failures, a side-panel action can briefly use Chrome’s debugger to move the pointer on the active HTTP(S) tab in the focused window. The controller must verify the same document, control and hit point before one press and release. A hover only moves the pointer. A text entry action can use this path to focus an eligible field, then rechecks focus and visibility before editing it locally. The step details indicate when native input was used.

The fallback needs a stable target. A missing index, conflicting actions, a covered or disabled control, or replacement of the target cannot authorize a press. If an earlier press might have reached the page, check the page before repeating the action. Background tabs continue to use DOM actions without switching focus.

See the [privacy notice](../packages/extension/PRIVACY.md#native-mouse-fallback) and [Ant Design tests](../scripts/bench-antd/README.md) for scope and limitations.

## Reading messages

In **Settings → Message font size**, choose 12, 14, 16 or 18 px. Check the live preview and click **Save** to apply it to messages and History. Body text defaults to 14 px with a line height of 1.75 times the font size.

Requests and replies support Markdown, including lists, tables and code. The renderer skips raw HTML and shows image descriptions without loading remote images. Links display the destination host or full URL. Check it before opening a link. **Copy answer** copies the original Markdown when available.

## Checking an answer

Ordinary chat checks proposed results locally against text in this task's most recent observations and supported parallel excerpts. Direct quotations can be traced to a step. A successful click alone does not confirm a business result. After a click, the same text already present in that tab before the click cannot confirm a change. A missing or contradictory quote prevents a verified result. Summaries can be displayed with supporting excerpts and an unverified label. A text match alone cannot establish that a fact is true, up to date or associated with the right record. A paraphrase, reformatting or a previously visible section that has scrolled out of view may fail the check.

For common English and Chinese commands such as **Save this draft**, verification looks for a new matching confirmation on the affected tab. A pending or failed status cannot confirm a save. Asking **What error appeared when saving?** can return the error as an answer. This local check recognizes specific phrases and the last recognized change in a request. Unusual wording, multiple operations or an unseen server response still require checking the site. For a lookup, a complete ID can also match the value of a newly revealed field such as `Order ID: A-790`.

For an explicit copy request, the side panel can offer **Read clipboard once** after clicking a recognized copy control. Check the source before relying on the text. The browser can still contain an older value. Read or paste it into the dedicated local review field only if appropriate. This field is separate from the chat composer.

## Give the agent a goal

| Request                                                                                         | What happens                                                                                                                           |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Click More, choose Details and wait for the dialog`                                            | Ordinary chat handles interactions on the current page, including forms and menus.                                                     |
| `Find "Pricing"`                                                                                | Locate a control on the current page. If the result offers a link, check it and click **Open selected** within 60 seconds to visit it. |
| `Read "Refunds"`                                                                                | Read around a literal phrase on the current page or on the tabs you picked.                                                            |
| `Across all tabs open Pricing, expand FAQ, then read Monthly`                                   | Select up to four pages first. Each selected page runs the same steps.                                                                 |
| `在「Docs」标签页打开「Guide」再读取「Install」；在「Store」标签页打开「Pricing」再读取「Pro」` | Select Docs and Store first. Each gets its own steps by exact title or hostname.                                                       |
| `在所有标签页帮我查查月费到底是多少`                                                            | Select the pricing pages first. A configured provider can infer steps for unfamiliar goals, but cannot see page text when planning.    |

### Choosing existing tabs

- Select 1–4 unpinned web tabs in the current window. Include the current page if it should take part. “All tabs” means all selected pages. A request that names tabs must identify each selected page exactly once, with a unique title or hostname.
- If you send an all-tabs or named-tab request without a selection, the side panel keeps your draft and asks you to choose the pages. Ambiguous names or a mismatch with your selection stop the request. To provide starting URLs instead, clear the selection using **Use current tab**.
- Each selection applies to one request. **Run again** and **Edit request** reuse the original selection. If a selected page closes, changes URL, moves to a different window or becomes unavailable, select the pages again.

A page task supports 1–6 steps. Quote literal labels to preserve punctuation. **Open** automatically follows an existing same-origin link in a fresh background tab. **Find** reveals a control. **Expand** opens a native HTML details element. **Read** ends the sequence with up to 1,200 characters of visible top-level text. The scan covers at most 4,096 text nodes and about 65,536 UTF-16 code units, so it can miss content.

Use ordinary chat for arbitrary clicks, edits, summaries or form filling. Keep **Current tab** selected for these requests. Page tasks cannot work inside frames or canvas, pass results between pages or write a final comparison. A failed page task stops without switching to ordinary chat. **The one-request planning limit applies only to page tasks.** Ordinary chat uses its own model loop, permissions and history.

## Where the model calls go

1. The [side panel](../packages/extension/src/components/Workflow.tsx) checks the user's selection before [binding pages](../packages/extension/src/agent/workflow/scope.ts) or calling a model. The lower-level workflow API retains its explicit `all` and `named` scopes. Callers outside the panel must enforce their own selection policy. [The runner](../packages/extension/src/agent/workflow/run.ts) deduplicates goals. It looks up exact plans or a safe quoted read variable for the same source URLs, then tries the local Chinese and English parser.
2. On a shared free-form goal, optional [Jev task matching](../packages/extension/src/agent/workflow/recipes.ts) can select from up to 16 previous successful planner instructions. The URL set must match. An allowlist of short public-information phrases and a month/year check restrict candidates. A selected plan must end with a nonempty read. The initial acceptance policy requires probability ≥0.93 and a lead ≥0.80. A miss, provider failure or low score leaves the instruction for the planner. A paraphrase is checked again on the next run to limit propagation of a bad match.
3. The [planner](../packages/extension/src/agent/workflow/planner.ts) sends all remaining unique goals in **one** JSON-mode chat completion. Every plan is validated before execution. Invalid output stops the run. There is no model retry or final summary request.
4. Each page proceeds when its own next step is ready. [Navigation](../packages/extension/src/agent/workflow/navigation.ts) subscribes to Chrome events and reconciles tab state. The [content script](../packages/extension/src/agent/parallel/targets.ts) checks a fresh exact match, then a unique matching label, role and destination from a past run. An ambiguous exact label stops there. Old element IDs and old excerpts never drive replay.
5. Unresolved controls can go to [Jev](../packages/extension/src/agent/parallel/jev.ts). Each question has up to 16 short labels and a none option. [Batching](../packages/extension/src/agent/workflow/decisions.ts) groups identical step targets for at most 8 ms of intended buffering or until four pages arrive. Each page gets a separate choice. Different goals or late arrivals can require more requests. A control decision needs probability ≥0.70, lead ≥0.25 and confidence ≥0.50. A rejection stops that chain. Steps already completed on sibling tabs survive.
6. Only a fully successful run teaches [local traces](../packages/extension/src/agent/workflow/traces.ts). Exact plans and variable prefixes are scoped by the source URL set for that goal. If the last read used the sole quoted literal verbatim and preceding steps agree, a changed literal can reuse the prefix. Reusable hints are keyed by page URL, action and target. The cache skips URLs with queries or fragments. Actual data is read again, with a bounded wait for late text.

Expand **Run details** to see the steps, how the plan was obtained and the request counts. **LLM** counts planning attempts and **Jev** counts decision requests including optional task matching. One Jev request may contain several questions. **Reused** counts validated control hints only. A saved plan with fresh exact control matches can show zero reused hints.

## Configuration, data and side effects

- **Settings → Jev acceleration** is on by default. Matching stays local until you enter a **TypeSafe API key** and click **Save**. If local control matching fails, TypeSafe’s [System One API](https://docs.typesafe.ai/api/system-one) (`jev-1.16.0`) can receive step goals and short labels from several pages. Labels may contain private information. Chrome stores the key on this device in `chrome.storage.local`, separately from chat settings. Turning Jev off retains it. Choose **Remove key**, then **Save**, to delete it.
- **Match saved tasks with Jev** is off by default. Enable it before learning a new planner task to let TypeSafe compare eligible new and past instructions. Changing the key or disabling matching discards these candidates. Clear remembered steps before learning a previously cached task again.
- **Settings → Advanced → Remembered steps → Clear now** clears reusable records. Plans, prefixes and control hints each hold up to 64 entries and expire after 30 minutes without a refresh. The current result and up to 256 generated tab IDs and URLs can remain in panel memory until the panel closes. Opened tabs and browser history may persist.
- For unfamiliar page tasks, configure your own OpenAI-compatible chat provider with JSON-object mode. The planner receives unresolved instructions and planning rules. It gets no page content, excerpts or separately bound tab URLs. Sensitive text in your instruction can still be transmitted.
- Ordinary chat can send tab information and page content to your chat provider and keeps sessions in **History**. **Settings → Advanced → Let chat read multiple tabs** lets your own provider receive excerpts from 2–4 tracked pages. It defaults off and does not add other existing tabs to chat. Page tasks work independently of this option. See the [extension privacy notice](../packages/extension/PRIVACY.md).
- An explicit instruction authorizes automatic background navigation. Source tabs stay open. Scrolling and disclosure state can change. Links are checked immediately before use, with heuristic filters for risky URLs. A website can perform side effects on a GET, redirect before detection, or execute scripts in response to an expansion. Use trusted sites. Stop prevents further steps and aborts pending model work. It cannot undo an issued browser action or close tabs that were already opened.

## Evidence and open questions

The [offline Chromium harness](../scripts/bench-workflow/README.md) drives the built side panel and content scripts. It requires all three destination navigations to overlap, changes prices on every trial and checks the UI against intercepted requests. The Chrome extension API and both providers are simulated.

| Trial with three pages and three steps per page | LLM | Jev |
| ----------------------------------------------- | --: | --: |
| Explicit steps, one site calls Pricing “Costs”  |   0 |   1 |
| Same request, new prices                        |   0 |   0 |
| One site changes both the link label and URL    |   0 |   1 |
| Unfamiliar phrasing, all controls exact         |   1 |   0 |
| Same phrasing, new prices                       |   0 |   0 |
| Eligible paraphrase with task matching enabled  |   0 |   1 |
| Repeat the paraphrase                           |   0 |   1 |

These counts establish the request paths on these fixtures. They do not measure installed-extension behavior, online model quality, live latency or the usual mix of user requests.

### Design choices worth testing

- [LLMCompiler](https://arxiv.org/abs/2312.04511) motivates dispatching independent work as dependencies become ready. This prototype runs independent chains. Cross-chain joins and branching would need explicit dependency and result types.
- [Agent Workflow Memory, section 5](https://arxiv.org/html/2409.07429v1#S5) and [Stagehand caching](https://docs.stagehand.dev/v4/best-practices/caching) motivate replaying validated steps with narrow variables. Test changed labels, duplicated names and stale links alongside successful repeats. Blindly replaying coordinates could hide a wrong action.
- TypeSafe's [skill selection](https://docs.typesafe.ai/cookbooks/skill_suggestion) and [fan-out](https://docs.typesafe.ai/patterns/fan-out) patterns fit choosing an existing plan and resolving multiple control choices. [Confidence](https://docs.typesafe.ai/confidence) is derived from the decision distribution. The thresholds above are provisional and need calibration on labeled examples.
- Measure saved tasks separately from control matching. If a planner would cost **P** ms, a Jev lookup costs **J** ms and the probability of correct reuse is **h**, sequential lookup costs roughly **J + (1 − h) P** before browser execution. It helps average latency when **h > J / P**, assuming comparable execution and negligible incorrect reuse. A miss adds latency. Racing both providers spends the very planner call this design aims to save.
- A real evaluation should separate cold tasks, exact repeats, variable substitutions, paraphrases and changed pages. For each, measure verified correct completions, false matches, abstentions, planner calls per correct completion, Jev questions and requests, and median and p95 time to first and last verified result. Compare with original chat, then add local planning, replay and the two Jev paths one at a time. Use held-out pages and near-miss controls before turning semantic reuse on by default.
