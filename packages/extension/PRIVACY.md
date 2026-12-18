# Privacy in the Page Agent extension

The [upstream terms and privacy notice](../../docs/terms-and-privacy.md) cover the original extension and its default testing API. This fork also supports TypeSafe's Jev service. Use only pages and instructions you can share with the relevant providers.

## What leaves your browser

- **Chat.** Ordinary tasks can send your request, tab titles, URLs and simplified page content to the configured chat provider. The default testing API is for evaluation with non-sensitive data only. In **Settings → Advanced**, **Include all tabs in chat context** expands the list of available tabs. **Let chat read multiple tabs** lets your own provider receive excerpts from 2–4 tracked tabs. Both options default to off.
- **Page tasks.** The same input can run supported steps across pages, open background tabs and extract text locally. For unfamiliar instructions, the planner can send unresolved goals to your non-demo chat provider once per task. It does not attach page contents or extracted results.
- **Jev acceleration** defaults to on and requires a TypeSafe key. Without a key, control matching stays local. When local matching misses, TypeSafe can receive the step goal and short control labels from several pages. **Match saved tasks with Jev** is off by default. Enabling it also allows TypeSafe to compare eligible new instructions with previous successful ones for the same pages.

## What stays on this device

Chrome's local extension storage keeps the TypeSafe key separately from chat settings. Turning Jev off retains the key. To delete it, choose **Settings → Jev acceleration → Remove key**, then save.

Ordinary sessions, including any multi-tab excerpts, are stored locally in **History**. Use History to delete them. Page-task results and reusable steps stay in panel memory. **Settings → Advanced → Remembered steps → Clear now** clears reusable records. The current result and generated tab IDs and URLs can remain until the panel closes. Opened tabs and browser history may persist.
