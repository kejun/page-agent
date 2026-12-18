# One instruction across tabs

Open the Page Agent side panel, type a request and press **Enter**. Use **Shift+Enter** for a new line. The same box handles ordinary chat and short page tasks. For supported tasks, Page Agent runs the pages concurrently, follows each page’s steps in order and shows a result for each page. No site integration, local daemon, CDP connection or debugger permission is required.

## Try it without a model key

Use a separate Chrome profile and public pages. This extension inherits all-sites access from Page Agent. Build with Node 24 and npm 11, or unpack the standalone ZIP.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
```

In `chrome://extensions`, enable Developer mode and load the extracted folder containing `manifest.json` or `packages/extension/.output/chrome-mv3`. Reload existing web pages. The standalone build is called **Page Agent** and has a separate extension ID. The upstream MCP launcher targets the store ID.

Open the [Python 3.12 docs](https://docs.python.org/3.12/) and [Python 3.13 docs](https://docs.python.org/3.13/) in two unpinned tabs in the same window. Click **Choose tabs**, select both pages and send `Read "Python"`. Check the highlighted excerpts. Use the arrow beside a result to inspect the page.

You can also supply 2–4 starting URLs in the request. Leave the picker empty and send this from an unpinned web tab or a standard Chrome new tab.

```text
Open https://docs.python.org/3.12/ and https://docs.python.org/3.13/, then open "Tutorial", then read "Using the Python Interpreter"
```

Expect four background tabs, one homepage and one tutorial per version. This example depends on the English link and heading remaining available.

## If chat cannot read the current tab

On an already open web page, chat can reconnect once if the content script is missing after an extension update. If the page is still unreadable, check Chrome’s site access and save any pending edits before reloading the tab. Chat stops after three consecutive waits with no observable page change. If a slow page is still loading, let it finish and check what has already happened before starting a new task.

A model retry in History means another request for the same decision. If the model returns an invalid action, validation prevents that action from reaching the page. A built-in click with an explicit index such as `{"index":"2"}` is normalized locally to `{"index":2}`. Malformed JSON is rejected.

## Give the agent a goal

| Request                                                                                         | What happens                                                                                                                           |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Click More, choose Details and wait for the dialog`                                            | Ordinary chat handles interactions on the current page, including forms and menus.                                                     |
| `Find "Pricing"`                                                                                | Locate a control on the current page. If the result offers a link, check it and click **Open selected** within 60 seconds to visit it. |
| `Read "Refunds"`                                                                                | Read around a literal phrase on the current page or on the tabs you picked.                                                            |
| `Across all tabs open Pricing, expand FAQ, then read Monthly`                                   | Run the same steps on up to four eligible pages in this window.                                                                        |
| `在「Docs」标签页打开「Guide」再读取「Install」；在「Store」标签页打开「Pricing」再读取「Pro」` | Assign different steps by exact tab title or hostname.                                                                                 |
| `在所有标签页帮我查查月费到底是多少`                                                            | An unfamiliar goal may need a configured chat provider to infer steps. The planner cannot see page text, so its guesses can fail.      |

**Choose tabs** limits one request to 1–4 unpinned web tabs in the current window. The selection overrides “all tabs” and clears after sending. Clear the picker before naming tabs or supplying starting URLs in the message. If any selected tab closes, changes URL, moves to another window or becomes unavailable, select the pages again. **Run again** and **Edit request** reuse the original manual selection. With no selection, “all tabs” skips unchanged results tracked by this panel. Ambiguous names, duplicate bindings and more than four sources stop the task.

A page task supports 1–6 steps. Quote literal labels to preserve punctuation. **Open** automatically follows an existing same-origin link in a fresh background tab. **Find** reveals a control. **Expand** opens a native HTML details element. **Read** ends the sequence with up to 1,200 characters of visible top-level text. The scan covers at most 4,096 text nodes and about 65,536 UTF-16 code units, so it can miss content.

Use ordinary chat for arbitrary clicks, edits, summaries or form filling. Leave **Choose tabs** empty for these requests. Page tasks cannot work inside frames or canvas, pass results between pages or write a final comparison. A failed page task stops without switching to ordinary chat. **The one-request planning limit applies only to page tasks.** Ordinary chat uses its own model loop, permissions and history.

## Where the model calls go

1. [Scope](../packages/extension/src/agent/workflow/scope.ts) binds pages before any model calls. [The runner](../packages/extension/src/agent/workflow/run.ts) deduplicates goals. It looks up exact plans or a safe quoted read variable for the same source URLs, then tries the local Chinese and English parser.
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
- Ordinary chat can send tab information and page content to your chat provider and keeps sessions in **History**. **Settings → Advanced → Let chat read multiple tabs** lets your own provider receive excerpts from 2–4 tracked pages. It defaults off. Page tasks work independently of this option. See the [extension privacy notice](../packages/extension/PRIVACY.md).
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
