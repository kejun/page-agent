# Privacy in the Page Agent extension

The [upstream terms and privacy notice](../../docs/terms-and-privacy.md) cover the original extension and its default testing API. This fork also supports TypeSafe's Jev service. Use only pages and instructions you can share with the relevant providers.

## What leaves your browser

- **Chat.** Ordinary tasks can send your request, tab titles, URLs and simplified page content to the configured chat provider. The default testing API is for evaluation with non-sensitive data only. **Settings → Advanced → Let chat read multiple tabs** lets your own provider receive excerpts from 2–4 tabs already tracked by this task. It defaults to off and does not expand the task’s tab list.
- **Page tasks.** The same input can run supported steps across pages, open background tabs and extract text locally. For unfamiliar instructions, the planner can send unresolved goals to your non-demo chat provider once per task. It does not attach page contents or extracted results.
- **Jev acceleration** defaults to on and requires a TypeSafe key. Without a key, control matching stays local. When local matching misses, TypeSafe can receive the step goal and short control labels from several pages. **Match saved tasks with Jev** is off by default. Enabling it also allows TypeSafe to compare eligible new instructions with previous successful ones for the same pages.

## Which tabs can take part

**Current tab** is the side panel default. Ordinary chat starts with the active tab. It can follow related tabs opened during the task, including pages opened by an action or by a tracked page. The previous all-tabs setting is no longer available. A saved value from an older version cannot enable it.

To use other existing pages, click **Current tab**. The picker reads eligible tab metadata, including titles and URLs, so you can choose 1–4 unpinned web pages in the current window. The panel also checks tab metadata when validating a selection. Only selected pages become sources. An “all tabs” request or a list of tab names alone cannot add existing pages. A selection clears after sending. **Run again** and **Edit request** reuse that selection. You can also supply 2–4 starting URLs with no manual selection to open new background tabs.

## Access to the current tab

Ordinary chat can read the web tab where you start the task, including a pinned tab. If that tab has no receiver after an extension update, the side panel can use Chrome’s `scripting` permission to load the bundled content script into the active HTTP(S) page. Recovery checks the tab, window and URL and retries the observation once. It never repeats a click or a form submission. This uses the extension’s existing site access.

## Native mouse fallback

The standalone extension requests Chrome's `debugger` permission at installation. Chrome may display a debugging banner during use. **Settings → Advanced → Native mouse fallback** defaults to on. Turning it off prevents new debugger attachments for this feature. The permission remains in the manifest.

For a side-panel click, hover or eligible text field focus, the controller can try three local hovers and hit checks on the same indexed target before any press. This includes multi-part labels and equivalent nested controls. If local attempts fail, the extension can briefly attach to the active HTTP(S) tab of the focused window. The only command is `Input.dispatchMouseEvent`. The content script checks the original document, control and hit point again after the move. A hover sends no press. A click or focus sends at most one press and release. The fallback does not focus a background tab, guess between independent actions or missing indexes, or replay a press with an unknown outcome.

Native focus during text entry is limited to writable text, search, email, URL and telephone inputs and text areas. Password fields and fields with payment card, password, one-time-code or WebAuthn autocomplete hints are ineligible. The content script verifies focus and visibility before writing. Neither the native mouse authorization record nor debugger commands include the text to be entered.

The extension does not open a debugging port. The chat provider, Jev and external callers receive no debugging interface or mouse coordinates from this feature. The switch is stored locally, and action results can indicate that the fallback was used.

## Optional site guidance and local clipboard review

When **Read llms.txt** is enabled, the extension can request `/llms.txt` from the current origin without credentials or a referrer. It rejects redirects and HTML fallbacks. Up to 1,000 characters of accepted plain text or Markdown can be included in chat requests. Treat site guidance as untrusted.

The model cannot read your clipboard. After a recognized copy action in a copy task, you can click **Read clipboard once** in the live side panel. If Chrome denies access, you can paste plain text into the local review field. This preview accepts at most 8,192 characters, expires 60 seconds after the action and is cleared on close or leaving the view. The extension does not send this preview to a model, save it to History or change the system clipboard during review. The page's own Copy action can change the system clipboard. Text you submit separately in chat or that is already on the page follows the ordinary chat rules above.

## What stays on this device

The side panel renders Markdown in messages and History. It skips raw HTML and renders image descriptions without fetching remote images. Only absolute HTTP(S) links without embedded credentials can be opened from Markdown. Clicking one opens a new tab without sending the referrer. Review the displayed destination before visiting an external site.

**Settings → Message font size** offers 12, 14, 16 and 18 px. The default is 14 px with a body line height of 1.75. Chrome saves this preference locally, separately from model settings. The extension does not send it to the model.

Chrome's local extension storage keeps the TypeSafe key separately from chat settings. Turning Jev off retains the key. To delete it, choose **Settings → Jev acceleration → Remove key**, then save.

During a chat task, a local check compares up to six recent DOM attempts, including page observations and action arguments, to avoid repeating an operation. It also tracks controls with missing click replies. These checks reset when the run ends. A short notice in the ordinary chat history can tell the model that a control was already tried. The checks make no separate model requests.

Ordinary sessions, including any multi-tab excerpts, are stored locally in **History**. The raw request and response details can contain private page data, including when the response fails validation. Redact them before sharing. Use History to delete them. Page-task results and reusable steps stay in panel memory. **Settings → Advanced → Remembered steps → Clear now** clears reusable records. The current result and generated tab IDs and URLs can remain until the panel closes. Opened tabs and browser history may persist.
