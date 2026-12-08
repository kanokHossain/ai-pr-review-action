# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-09

### Added

- Pull request review through any OpenAI-compatible chat completions API (`base-url`, `model`, `api-key`).
- One summary comment per pull request, found by a hidden marker and updated on every push.
- Optional inline review comments on changed lines, most severe first, capped by `max-inline-comments`, and not repeated on later pushes.
- Strict JSON response format validated with zod, with one corrective retry on invalid output.
- Mapping of findings to lines in the diff; findings outside the diff are dropped instead of failing the run.
- Exclude globs with sensible defaults for lockfiles, build output, minified files and snapshots.
- Diff chunking by `max-diff-chars`, with a `max-chunks` ceiling on requests per run.
- `language`, `system-prompt-extra`, `fail-on`, `skip-draft`, `skip-bots` and `timeout-seconds` inputs.
- `summary` and `findings-count` outputs, plus the summary in the job summary.
- Runs on the `node24` runtime.

[0.1.0]: https://github.com/kanokHossain/ai-pr-review-action/releases/tag/v0.1.0
