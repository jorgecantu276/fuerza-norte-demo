# Spanish copy review

From the app root, run `npm ci`, `npm ci --prefix tools/copy-qa`, and `node tools/copy-qa/audit.mjs`. This optional tool has its own dependencies. It downloads the pinned quantized Hugging Face model on first use and runs inference locally. It extracts static phrase candidates from the source and never reads membership or payment data.

Find scores and locations in `tools/copy-qa/results.json`. A cosine score of 0.79 or higher flags a pair for review. A repeated label can help readers stay oriented or confirm an action. Review the context before editing.

For a cached-only run in PowerShell, set `$env:HF_LOCAL_MODEL_PATH=(Resolve-Path tools/copy-qa/cache).Path` before invoking the script. If the tool is outside the repository, set `GYM_COPY_APP_DIR` to the directory containing the app's `package.json`.
