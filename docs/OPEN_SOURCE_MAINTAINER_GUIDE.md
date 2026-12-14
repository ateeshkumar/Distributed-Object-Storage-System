# Open-source maintainer guide

## Current repository setup

GitHub currently reports this repository as **public**, licensed under **MIT**, with Issues and pull requests enabled. The owner is a personal account, not an organization; there are no GitHub Teams to assign. The `@ateeshkumar` CODEOWNERS entry names the current maintainer. The connected GitHub metadata shows no rulesets; legacy branch protection could not be checked through the available connection.

Contributor policies and templates are stored in the repository:

- [Contributing](../CONTRIBUTING.md)
- [Code of Conduct](../CODE_OF_CONDUCT.md)
- [Security Policy](../SECURITY.md)
- [Support](../SUPPORT.md)
- [Issue forms](../.github/ISSUE_TEMPLATE/)
- [Pull request template](../.github/pull_request_template.md)
- [CODEOWNERS](../.github/CODEOWNERS)
- [CI checks](../.github/workflows/ci.yml)

## Configure protection for `main`

After the CI workflow has completed successfully at least once, create a branch ruleset in **Settings → Rules → Rulesets → New branch ruleset**:

1. Name it `protect-main`, set enforcement to **Active**, and target the `main` branch.
2. Require a pull request before merging. Set one approving review and require code-owner review if another maintainer is available to review owner-authored changes.
3. Require the **Backend checks** and **Frontend checks** status checks. GitHub can offer them after CI has reported them on a commit.
4. Require conversation resolution and dismiss stale approvals after new commits.
5. Block force pushes and branch deletion. Keep bypass access limited to repository maintainers.

With one maintainer, `@ateeshkumar` can review community pull requests. If the owner authors a pull request, a one-approval rule requires a second maintainer; either add a trusted maintainer or decide how owner-authored changes should be handled before enforcing that rule.

GitHub settings are separate from repository files. The GitHub connection available during this setup can read repository metadata but cannot write branch rules or vulnerability-reporting settings, so the ruleset must be enabled in repository Settings.

## Enable private vulnerability reports

In **Settings → Security and quality → Advanced Security**, enable **Private vulnerability reporting**. Contributors can then use **Security → Advisories → Report a vulnerability** as described in [SECURITY.md](../SECURITY.md). Do not ask reporters to publish exploit details in an issue.

## Teams and organization ownership

This project is currently owned by a personal account. GitHub Teams are organization features, so public contributors do not need to join a team and no team can be added to this repository as it stands. Keep outside contributors on the fork-and-pull-request path; grant write access only to trusted maintainers.

If the project later moves to an organization:

1. Create a team such as `maintainers` and grant it repository maintain access.
2. Replace `@ateeshkumar` in `.github/CODEOWNERS` with `@organization/maintainers` (or list multiple code-owner teams by area).
3. Require code-owner review in the `main` ruleset and keep administrator bypass limited to maintainers.

GitHub currently has Discussions disabled for this repository. Issues already support questions and feature proposals; enable Discussions in **Settings → General → Features** only if you want a separate community Q&A area.
