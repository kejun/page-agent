# Privacy Policy for Page Agent Extension

This document has moved. Please see our full **[Terms of Use & Privacy](../../docs/terms-and-privacy.md)**.

Online: https://github.com/alibaba/page-agent/blob/main/docs/terms-and-privacy.md

## Research fork additions

The optional **Parallel** view can send a search goal and short control labels from multiple selected pages in one request to TypeSafe. Its key stays in panel memory and is sent directly to the provider. Local exact matches bypass the provider. The separate **Read tabs in parallel** chat option can send text excerpts from tracked tabs to your configured chat provider and save them in local chat history. Both options default to off. See [data flow and limitations](../../docs/parallel-jev.md#execution-and-data-boundaries) before using either with sensitive data.

The main chat box also recognizes [one-instruction workflows](../../docs/one-command.md#configuration-data-and-side-effects). Recognized requests can automatically open background tabs, reveal controls and expand native disclosures. For unfamiliar goals, the workflow can send unresolved instruction text to the configured non-demo chat provider once. A separate optional Workflows key enables sending control goals and candidate labels to TypeSafe. Enabling **Match saved tasks with Jev** also allows new and earlier eligible instructions to be sent to TypeSafe. Both Jev options are off by default.

Workflow results, source addresses, traces and the workflow key are kept in side-panel memory. Use **Clear traces** for results and reusable records, and **Clear key** for the workflow key. The session retains generated tab IDs and URLs to avoid including unchanged results in subsequent all-tab requests. Closing the panel disposes of that session. Browser tabs and browser history may remain.
