# Security policy

## Supported versions

Security fixes are made on the latest `v1` release. Pin to `@v1` to receive them, or to a full commit SHA if you prefer to update deliberately.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's private vulnerability reporting on this repository (**Security > Report a vulnerability**). You can expect an acknowledgement within a few days.

## How the action handles secrets and untrusted input

- The `api-key` and `github-token` inputs are registered as secrets with the runner, so they are masked in logs. The API key is only sent in request headers to the configured `base-url` and is redacted from error messages.
- The action never checks out or executes code from the pull request. It reads the diff through the GitHub REST API.
- Pull request titles, descriptions and diffs are untrusted. The system prompt tells the model to ignore instructions inside them, but prompt injection cannot be ruled out. Treat the review as advice: it can be wrong, and it must never gate a merge on its own without human review.
- The diff is sent to the model provider you configure. Do not use a provider your organisation has not approved for your code.
- See the README section on forks before using `pull_request_target`.
