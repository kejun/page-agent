# One instruction across tabs

Try the extension from the **main chat box**. A recognized request becomes one or more short plans. Each page follows its own steps in order. Pages run concurrently and return verifiable excerpts. No website integration, local daemon, CDP connection or debugger permission is required.

## Try it without a model key

Use a separate Chrome profile and public pages. This extension inherits all-sites access from Page Agent. Build with Node 24 and npm 11, or unpack the standalone ZIP.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
```

In `chrome://extensions`, enable Developer mode and load the extracted folder containing `manifest.json` or `packages/extension/.output/chrome-mv3`. Reload existing web pages. The standalone build is called **Page Agent · Parallel** and has a separate extension ID. The upstream MCP launcher targets the store ID.

Open the side panel on an ordinary unpinned web tab. Paste this single line into chat.

```text
打开 https://docs.python.org/3.12/ 和 https://docs.python.org/3.13/，再打开「Tutorial」，然后读取「Using the Python Interpreter」
```

Expect four background tabs, one homepage and one tutorial per version. Each result card should show the source path and highlight the requested text. Click its arrow to inspect the result tab. The sample depends on the English link and heading remaining present and unique. Two or more explicit URLs can also start from a standard unpinned Chrome new tab.

## Give the agent a goal

| Example                                                                                         | Routing                                                                                                                                        |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `Across all tabs open Pricing, expand FAQ, then read Monthly`                                   | Same chain on up to four existing pages. The link, native disclosure and text must exist.                                                      |
| `在所有标签页帮我查查月费到底是多少`                                                            | Ask the configured planner for a shared plan on the first unfamiliar run. Page text is unavailable to that planner. An inferred path can fail. |
| `在「Docs」标签页打开「Guide」再读取「Install」；在「Store」标签页打开「Pricing」再读取「Pro」` | Distinct plans assigned to tabs using exact titles or hostnames.                                                                               |
| `在当前页面展开「FAQ」，再读取「退款」`                                                         | One chain on the current page.                                                                                                                 |
| `在所有标签页每月收费多少`                                                                      | With opt-in matching, a successful plan for the same pages may answer a paraphrase.                                                            |

- The scope comes from the user's message. Current-window web tabs must be unpinned. **All tabs** excludes unchanged result tabs tracked by this panel. Ambiguous names, duplicate bindings and more than four sources stop the workflow. Use a dedicated window or name the sources.
- Quote labels to preserve punctuation. A supported chain has 1–6 steps. **Open** follows an existing same-origin link in a fresh background tab. **Find** reveals a control. **Expand** opens a native HTML details element. **Read** is terminal and returns up to 1,200 characters of visible top-level DOM text around a literal phrase. The scan is bounded to 4,096 text nodes and approximately 65,536 UTF-16 code units. It can miss content.
- Explicit workflows have no action for submitting forms, arbitrary clicks, editing, downloads, cross-origin link discovery, frames or canvas. The engine cannot yet pass an output from one chain as the input of another or synthesize a final comparison. A completed step confirms a browser-level observation. It cannot prove the plan answered the intended question.
- Some ordinary requests, including single-page summaries, stay in the original agent. **The one-request planner budget is specific to the workflow path.** Ordinary chat uses its own model loop, permissions and history. A failed workflow does not automatically enter that loop. [Manual Parallel and earlier options](parallel-jev.md) remain available.

## Where the model calls go

1. [Scope](../packages/extension/src/agent/workflow/scope.ts) binds pages before any model calls. [The runner](../packages/extension/src/agent/workflow/run.ts) deduplicates goals. It looks up exact plans or a safe quoted read variable for the same source URLs, then tries the local Chinese and English parser.
2. On a shared free-form goal, optional [Jev task matching](../packages/extension/src/agent/workflow/recipes.ts) can select from up to 16 previous successful planner instructions. The URL set must match. An allowlist of short public-information phrases and a month/year check restrict candidates. A selected plan must end with a nonempty read. The initial acceptance policy requires probability ≥0.93 and a lead ≥0.80. A miss, provider failure or low score leaves the instruction for the planner. A paraphrase is checked again on the next run to limit propagation of a bad match.
3. The [planner](../packages/extension/src/agent/workflow/planner.ts) sends all remaining unique goals in **one** JSON-mode chat completion. Every plan is validated before execution. Invalid output stops the run. There is no model retry or final summary request.
4. Each page proceeds when its own next step is ready. [Navigation](../packages/extension/src/agent/workflow/navigation.ts) subscribes to Chrome events and reconciles tab state. The [content script](../packages/extension/src/agent/parallel/targets.ts) checks a fresh exact match, then a unique matching label, role and destination from a past run. An ambiguous exact label stops there. Old element IDs and old excerpts never drive replay.
5. Unresolved controls can go to [Jev](../packages/extension/src/agent/parallel/jev.ts). Each question has up to 16 short labels and a none option. [Batching](../packages/extension/src/agent/workflow/decisions.ts) groups identical step targets for at most 8 ms of intended buffering or until four pages arrive. Each page gets a separate choice. Different goals or late arrivals can require more requests. A control decision needs probability ≥0.70, lead ≥0.25 and confidence ≥0.50. A rejection stops that chain. Steps already completed on sibling tabs survive.
6. Only a fully successful run teaches [local traces](../packages/extension/src/agent/workflow/traces.ts). Exact plans and variable prefixes are scoped by the source URL set for that goal. If the last read used the sole quoted literal verbatim and preceding steps agree, a changed literal can reuse the prefix. Reusable hints are keyed by page URL, action and target. The cache skips URLs with queries or fragments. Actual data is read again, with a bounded wait for late text.

**LLM** counts planning attempts and **Jev** counts decision requests including optional task matching. One Jev request may contain several questions. **Reused** counts validated control hints only. A saved plan with fresh exact control matches can show zero reused hints. The route above the counters identifies how the plan was obtained.

## Configuration, data and side effects

- For unfamiliar phrasing, configure a non-demo, OpenAI-compatible chat provider with JSON-object mode in Settings. The workflow planner receives unresolved instruction text plus its contract. It receives no DOM, extracted results or separately bound tab URLs. Sensitive information typed into a goal may still be transmitted.
- Open **Workflows** under the main chat and enter a TypeSafe key to enable semantic control selection. The key is separate from the manual Parallel view. A miss sends a goal and candidate labels to TypeSafe's [System One API](https://docs.typesafe.ai/api/system-one), model `jev-1.16.0`. Labels can contain private data. Use authorized pages only.
- **Match saved tasks with Jev** defaults off. Turn it on **before** learning the original planner task. Eligible new and historical goal phrases can then be sent to TypeSafe. Disabling it or changing the key clears these candidates. Clear traces before learning again if a previous exact run is already cached.
- The workflow key and reusable traces live in the side panel's memory. Plans, variable prefixes and hints each hold up to 64 entries. Lookup expires records 30 minutes after learning or refreshing. **Clear traces** clears reusable entries and the displayed result. **Clear key** removes the workflow key. Up to 256 generated tab IDs and URLs remain in panel memory to distinguish results from inputs. Closing the panel discards the in-memory session. The original chat provider settings and history have their own storage.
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
