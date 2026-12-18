# Page Agent Parallel — extension research build

This fork adds three independent ways to reduce latency in a general-purpose Chrome extension. It requires no website changes. The upstream project is MIT licensed. Source references below are pinned to [d8dd334](https://github.com/alibaba/page-agent/tree/d8dd334487cb2de14206aa8ca939a1613cd612dc), package version 1.12.4.

## Try the build

Use Node 24 and npm 11. From the repository root run the following in a POSIX shell.

```sh
npm ci
PAGE_AGENT_STANDALONE=1 npm run build:ext
```

In `chrome://extensions`, enable Developer mode and load `packages/extension/.output/chrome-mv3` as an unpacked extension. If using a packaged ZIP, extract it first and select the directory containing `manifest.json`. Reload previously open pages. Prefer a separate test profile with public pages. The fork inherits the upstream all-sites permission. It adds no debugger or native messaging permission.

The standalone flag names the extension **Page Agent · Parallel** and omits the upstream manifest key. Its path-derived ID avoids replacing an existing store install. The upstream MCP launcher targets the store ID and will not address this standalone build. Building without the flag preserves upstream ID behavior.

| Entry                                                | Best use                                               | Model calls                                                                                     | What changes in the browser                                                                |
| ---------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Side panel → **Parallel**                            | Find a destination on up to four selected pages        | Zero for unique exact labels. With opt-in, one batched Jev request for remaining eligible pages | Scrolls to and highlights matches. Only reviewed HTTP(S) links open in new background tabs |
| Settings → Advanced → **Read tabs in parallel**      | Compare text across 2–4 tracked pages in ordinary chat | One chat tool invocation can gather N excerpts. The planner may need further calls              | No switching, scrolling or clicking by the read tool                                       |
| Settings → Advanced → **Fast clicks (experimental)** | Repeated ordinary clicks on responsive pages           | Preserves the planner                                                                           | Checks the target and waits for local changes after a click                                |

**Try a search.** Open two public pages that both have a Pricing link. Select those tabs, enter `Pricing`, and choose **Find in tabs**. Expect a Local result per unique match. Check the destination URLs you want, then choose **Open selected**. The new tabs can still be loading when the operation returns. Re-run the search if the preview expires.

**Try semantic matching.** Select a site using another term such as Plans. Enable **Use Jev**, enter a TypeSafe key in that panel and search for `where to find subscription costs`. The model can abstain. Use the key only in the Jev field. The ordinary chat API is configured separately.

**Try a comparison.** Configure a non-demo chat provider. Enable **Read tabs in parallel** and ask the agent to compare the cancellation policy on two pages it has opened. For pages already open, the upstream **Experimental include all tabs** option makes other eligible tabs in that window visible to chat. Use a dedicated window with just the test pages. The Parallel panel selection does not restrict the separate chat agent. Verify that a `read_tabs` call appears in chat history. A model may choose a different tool.

## Why the upstream path serializes work

1. [MultiPageAgent](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/extension/src/agent/MultiPageAgent.ts#L26-L73) constructs one TabsController and one RemotePageController per agent. Each step syncs the window and waits for the current tab. [TabsController](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/extension/src/agent/TabsController.ts#L137-L180) switches its current ID when opening a tab. Concurrent switch-then-read calls against one controller risk reading another job's target.
2. [PageAgentCore.execute](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/core/src/PageAgentCore.ts#L238-L304) observes one page and requests one action. Its Zod union represents one selected tool. [OpenAIClient](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/llms/src/OpenAIClient.ts#L40-L58) disables parallel tool calls. Enabling a provider flag alone would leave the shared target and parser unchanged.
3. One normal click schedules 300 ms for [pointer movement](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/page-controller/src/utils/index.ts#L58-L67), 100 + 200 ms [around activation](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/page-controller/src/actions.ts#L74-L126) and another 1,000 ms in [RemotePageController](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/extension/src/agent/RemotePageController.ts#L113-L119). The next core step normally waits 400 ms. These nominal timers sum to **2 s** before accounting for model, rendering or network latency. The [new-URL observation](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/core/src/PageAgentCore.ts#L548-L555) can add another 500 ms after the snapshot, including the first non-empty URL.
4. The old [mask heartbeat reader](https://github.com/alibaba/page-agent/blob/d8dd334487cb2de14206aa8ca939a1613cd612dc/packages/extension/src/agent/RemotePageController.content.ts#L30-L58) schedules three storage reads every 500 ms per injected page, even while idle. Background throttling can change the observed rate.

## Execution and data boundaries

### Local first, one model round when needed

[ParallelPanel](../packages/extension/src/components/ParallelPanel.tsx) sends tab-addressed commands through [batch.ts](../packages/extension/src/agent/parallel/batch.ts). The side panel uses [tabs.sendMessage](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-sendMessage) with an explicit tab ID and top frame. This path avoids the shared current-tab pointer, the agent selector map and service worker relay. [queue.ts](../packages/extension/src/agent/parallel/queue.ts) serializes work per tab within a batch, limits concurrency, preserves input order and isolates failures. Local results stream as they arrive. The single semantic request waits for the last candidate scan or its 2 s deadline. A slow tab can therefore delay all semantic results.

[targets.ts](../packages/extension/src/agent/parallel/targets.ts) inspects rendered top-level links, headings, buttons and tabs. It excludes disabled, hidden and editable targets. It rejects pages above 1,500 candidate nodes and labels longer than 80 UTF-16 code units. A unique match after whitespace and case normalization is revealed immediately. Exact duplicates stop that tab. For long pages a word-overlap heuristic favors relevant labels before the 16-candidate cutoff. The correct match can fall outside that list. No iframe or shadow-root recursion, virtualized off-DOM rows, image-only controls or canvas interaction is provided here.

[Jev adapter](../packages/extension/src/agent/parallel/jev.ts) uses [System One](https://docs.typesafe.ai/api/system-one) and [Choice](https://docs.typesafe.ai/primitives/choice), pinned to [jev-1.16.0](https://docs.typesafe.ai/models). The shared state is the user's goal. Each page gets its own question and a list of anonymized option IDs with label descriptions plus a none option. TypeSafe receives all those questions in one HTTP request. Group only pages permitted to share that request. The adapter never accepts code, arbitrary tool names or generated URLs.

The starting thresholds are selected probability ≥ 0.70, margin over runner-up ≥ 0.25 and provider confidence ≥ 0.50. All must pass. The percentage in the UI is the selected probability. It is not measured accuracy. Invalid model IDs, distributions or option sets fail the remote batch. An uncertain or none choice only affects its own page. Requests time out after 5 s with no automatic retry or transfer to the chat model.

The API key lives in the panel's state. Leaving the view or disabling matching clears the field. Only the TypeSafe request gets the key. The extension does not deliberately include tab metadata, hrefs, form values, full DOM or screenshots in the Jev request. **Goals and labels can contain private information.** Literal URL and email filtering in labels is best effort. Use semantic mode only on approved data. The provider's retention and processing terms apply.

### Verification before navigation

Each document holds weak references to its current candidates, identified by random IDs. A new search invalidates the previous map. A matching response must come back to the original document and a connected, visible node with unchanged role, label and destination. Opening a reviewed link consumes its ID, checks the source window, URL and pending navigation again, and calls `tabs.create` with the exact approved URL. The preview has a 60 s lifetime from discovery. Server redirects and side effects of visiting a URL remain possible. Stop halts new work and aborts remote inference. It cannot retract a delivered scroll, a network request already received or a tab Chrome has created.

### Ordinary chat and fast clicks

[readTabs.ts](../packages/extension/src/agent/parallel/readTabs.ts) registers the optional `read_tabs` tool only for the side panel with a non-demo endpoint. It validates task membership, URL, window, live status and pinned state. Each excerpt is bounded to 1,200 code units from at most 4,096 text nodes and 65,536 normalized code units. A query is a literal, up to 80 code units. Results are untrusted data. Page text remains a prompt-injection risk. Excerpts can go to the configured chat provider and local chat history. This tool does not send text to Jev.

[Fast clicks](../packages/page-controller/src/actions.ts) preserve pointer, focus and click events while checking hit targets for occlusion, replacement or disabled state. [clickSettlement.ts](../packages/extension/src/agent/clickSettlement.ts) begins observation before activation. It waits for 80 ms of local quiet after changes, allows 220 ms for an initial change and schedules a 500 ms ceiling for sustained changes or busy controls. Navigation can interrupt the response. Uncertain delivery calls for a fresh observation. DOM quiet is not proof of business success. Input reuses the fast pointer path but keeps its post-input wait. Ordinary chat retains the core step and URL delays. The [mask listener](../packages/extension/src/agent/maskState.ts) uses a startup snapshot, storage changes and a two-second owner timeout. The upstream chat heartbeat remains shared, so avoid multiple concurrent chat sessions in one Chrome profile.

## Measurements and validation

| Experiment                                                                           | Baseline p50 | Modified p50 | Checks                                                                      |
| ------------------------------------------------------------------------------------ | -----------: | -----------: | --------------------------------------------------------------------------- |
| [Four warm Chromium tabs](../scripts/bench-tabs/README.md), concurrency 1 vs 4       |    333.03 ms |    108.78 ms | 20 paired rounds across four concurrency settings. All 320 records verified |
| [Compiled click handler](../scripts/bench-extension/README.md), 110 ms async fixture |    601.70 ms |    191.45 ms | 10 pairs. All 20 calls clicked and updated exactly once                     |

The tab experiment uses the actual queue with loopback HTTP waits of 45–115 ms. The median of paired time ratios is 3.14×. The click experiment measures local dispatch through handler reply. It excludes the separate 1,000 ms remote timer. Neither experiment includes an installed MV3 extension, an external model, production traffic or the full chat loop. Do not multiply the ratios. The [compiled UI smoke test](../scripts/bench-extension/smoke.mjs) uses real Chromium pages with Chrome APIs and the provider mocked. It cannot validate extension permissions, actual sender metadata, background service worker lifecycle or Jev quality.

Run offline checks from the repository root.

```sh
npm run typecheck
npm run lint
npm test
node scripts/bench-tabs/verify.mjs scripts/bench-tabs/results.json packages/extension/src/agent/parallel/queue.ts
```

For a live contract check, set `TYPESAFE_API_KEY` in the environment and explicitly run `npm run test:live -w @page-agent/ext`. This makes one billable synthetic request with English and Chinese choices and a negative example. The test skips when the variable is absent. Passing that test would only validate these examples.

## Next experiments in order

1. **Measure the installed extension.** Hold the pages, profile, tasks, chat provider and machine constant. Compare upstream, local only, local + Jev, chat with parallel reads and fast clicks separately, then together. Include similar labels, navigation during inference, stalled tabs and hidden content. Record time to first verified result, time until all required outcomes, p50/p95, correct task completion, wrong targets, abstentions, retries, requests and tokens. Include timeouts and report human confirmation separately.
2. **Calibrate decisions.** Label the intended control or none for each snapshot. Split by site and language. Measure candidate recall before testing the model. Plot accepted-match precision against coverage and latency by threshold. If the correct control is often missing from the shortlist, improve retrieval before changing models. If a slow tab dominates p95, compare a short batching window with the current all-page barrier.
3. **Reduce repeated work.** Cache per-document structural signatures with invalidation and always resolve live nodes again. Compare against full DOM extraction. Separate the index from highlight overlay creation. Measure cache hits for stable planner prefixes before and after moving volatile timestamps to the end.
4. **Only then extend actions.** Keep a planner for decomposition. Execute independent, preconditioned reads concurrently. Serialize actions that compete for focus, clipboard, account or shared business records. Never speculate on an irreversible action. Give every write an explicit review boundary and a verifiable outcome. Split model retries from tool execution before any multi-write tool. A dropped response means unknown outcome.
5. **Use a different transport only for a measured gap.** CDP can help with accessibility trees, trusted input or tracing. It does not remove model latency or dependency edges. Benchmark those workloads separately before adding a debugger permission or requiring a CLI.
