# GitHub draft review

Configure `NIGHTWATCH_GITHUB_REPO` and `NIGHTWATCH_GITHUB_TOKEN` in the ignored
local environment. Copy the candidate identity and base revision from the
validated remediation receipt.

```sh
npm run github:review -- publish IDENTITY --db PATH --revision BASE_SHA --write
npm run github:review -- status IDENTITY --db PATH --revision BASE_SHA
```

For an explicitly approved live shift, add `--publish-drafts` to the nightshift
command. The runtime checks for locally validated candidates after each completed
epoch. Smoke mode rejects draft publishing.

Without `--write` publishing performs no network activity. Status makes only
remote GET requests. No shell, filesystem paths, merge or approval operations
are exposed.

## Approval and trust boundary

The operator must explicitly approve the exact, case-sensitive owner/repo,
current default base branch, trusted committed base revision, required check
names and optional candidate Sonar project/origin. Keep the SQLite database
and this configuration under trusted local control: a forged database is not
an independently authenticated local test receipt. Only existing remediation
rows with `AWAITING_REMOTE_CHECKS`, the approved revision, a validated agent
receipt/session and a recorded local patch are accepted. This relies on the
existing worker's protected local validation; it does not rerun commands.

The only publishable bytes are the currently vetted `src/date-policy.ts`
file with its single `v1-only` initialization changed to `v1-and-v2-slash-iso`.
The original comment, declaration and LF newline bytes must match exactly.
No proposal-selected paths, commands, commit messages or destinations are used.
Changes to that vetted source require a separately reviewed implementation.

Pass a **dedicated fine-grained GitHub token** through `ReviewConfig.token`,
restricted to this one approved repository, with Contents read/write,
Pull requests read/write, Checks read, and repository metadata read. Do not
reuse a general automation/admin token. Scoping is an operator responsibility;
the API cannot attest that a supplied token has no broader permissions. Obtain
any organization approval before use. Never put credentials in CLI arguments,
receipts or logs. Sonar uses a separate optional token. Exceptions and upstream
bodies are not returned. No environment or personal files are read.

## Actual REST protocol

All GitHub requests use fixed `https://api.github.com/repos/{owner}/{repo}`,
API version `2022-11-28`, redirect rejection and a 10-second request timeout.

- `GET /repos/{owner}/{repo}` checks exact destination/default branch.
- `GET .../git/ref/heads/{base-or-candidate}` checks the exact ref/commit.
- `GET .../commits/{sha}` checks the recorded commit and candidate parent.
- `GET .../contents/src/date-policy.ts?ref={sha}` verifies exact before/after
  bytes. The GitHub-reported blob ID links that content to the write receipt
  and candidate diff.
- `POST .../git/refs` creates `refs/heads/nightwatch-{identity}` at the recorded
  revision (the documented Git references creation API, not a branch command).
- `PUT .../contents/src/date-policy.ts` supplies the base64 approved bytes,
  candidate branch and exact original blob `sha` update precondition.
- `GET .../compare/{base}...{candidate}` requires one commit, one modified file,
  one addition/deletion and the approved resulting blob. Candidate parent must
  be exactly the recorded base; candidate head is checked again.
- `GET .../pulls?state=open&head={owner}:{branch}&base={base}&per_page=100`
  reconciles an existing genuine draft with matching repositories, refs and SHAs.
- `POST .../pulls` uses `draft: true`. No ready-for-review, approval, merge or
  branch-force-update endpoints exist here.
- `GET .../pulls/{number}` revalidates the draft during status reads.
- `GET .../commits/{candidate}/check-runs?per_page=100` reads checks for that
  exact revision. Missing/running checks remain pending; failed conclusions,
  duplicate required names, malformed or truncated data fail closed.

The branch is anchored to the locally validated revision. A newer default
branch must descend from that revision and still contain the same original
policy bytes. Before each write the default base and original bytes are rechecked. Following
branch creation the ref is checked; following content or PR writes the candidate
commit, exact diff, bytes and external head are checked. Unrelated preexisting branches
are rejected rather than adopted. SQLite transactions record ref/content/PR
intent before mutations and validated publication receipts after checkpoints.
Repeated calls reconcile external success after lost content/PR responses; they
do not blindly repeat ambiguous writes. A missing branch after a ref intent,
base-only branch after a content intent, or missing PR after a PR intent is
rejected and requires operator investigation. No automatic destructive cleanup.
Remote requests and SQLite cannot form a distributed transaction.

## Real candidate gates and limitations

Repository CI runs on `nightwatch-*` pushes and pull requests. The check reader
requires the configured job name from the GitHub Actions app on the candidate
revision. Branch protection configuration remains subject to repository settings.

When configured, `readSonarQuality` receives the candidate branch and exact
candidate SHA. Enable actual branch analysis in Sonar and CI (which may require
a paid plan). The helper uses `/api/project_analyses/search` followed by
`/api/qualitygates/project_status?analysisId=...`; an analysis of main never
substitutes for a candidate analysis. Without configured Sonar, or with pending,
unavailable or mismatched-revision analysis, verification stays pending.
Only real successful required GitHub checks **and** a real candidate Sonar pass
return `VERIFIED`. That state is a read-time assessment, never permission to merge.
Human review and scoped repository approvals remain mandatory.

Status checks record GitHub's review decision when it matches the candidate SHA.
Reports list pending approvals with the PR URL, draft status and last observation
time. A missing result appears as approval unconfirmed. The status command
also saves revision-matched SonarQube findings when configured.
[GitHub's review decision reference](https://docs.github.com/en/graphql/reference/pulls#pullrequestreviewdecision)

Responses have runtime schemas and a post-read size ceiling. This is not a
streaming transport byte cap; use a trusted bounded HTTP transport if required.
There is no pagination beyond 100 check runs: incomplete results are rejected.
There is no atomic GitHub head compare-and-swap across these endpoints; use an
exclusive bot-owned branch namespace and no competing writers. A moved head,
base or malformed checkpoint fails closed; status is not a permanent attestation.
The modules do not run tests on GitHub, configure CI/Sonar, approve tokens, or
retry failed local remediation. All tests inject mocked fetch; no live service
or credentials are needed.
