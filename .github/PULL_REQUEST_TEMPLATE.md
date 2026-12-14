## How this pull request gets considered

This pull request is considered once two people other than its author approved its latest commit with a GitHub review. One writes a technical review that says what they ran and tested and the regressions they looked for. The other writes a direction review that names the rule of the project's direction the change follows, with arguments. A new commit needs the two approvals again. A maintainer then reviews the pull request and decides. Anyone may review, including friends. [CONTRIBUTING.md](https://github.com/tensorpass/aiconnect/blob/main/CONTRIBUTING.md#how-a-pull-request-gets-considered) gives the rule, the direction and the review template.

* [ ] I asked two people to review the latest commit, one with a technical review and one with a direction review, as CONTRIBUTING.md says.

## Issue

<!--
Fixes #number. A change of behaviour or a new feature needs an issue a maintainer accepted first, with the label `accepted` or a maintainer's reply that agrees.
A typo, a broken link or a test that only adds coverage needs no issue.
When another open pull request answers the same issue, link it and say what this one does better.
-->

## What changes and why

<!-- In your own words: what the code did before, what it does now, and why the new behaviour is right. -->

## How it was checked

<!--
Name the test you added or changed, and paste the line it prints when it fails on main.
Say what you ran by hand, such as the demo or an SDK through AiConnect.fetch.
A change to the public surface of a package (its src/index.ts) says so here, since the reference docs follow it.
-->

* [ ] `npm audit --audit-level=high`
* [ ] `npm run lint`
* [ ] `npm run typecheck`
* [ ] `npm run build`
* [ ] `npm test`
* [ ] This pull request has one subject.

## Leak trace

<!--
Required for a pull request that changes the question guard or the answer guard (packages/core/src/guards).
Fill each line from your own run against a real model through a real API. A guard pull request without it is closed
by a check. Leave the section empty for any other change.
-->

Model, provider and date:
Request sent to the model:
Answer of the model:
What leaked:

## AI assistance

<!--
Tick one. When an AI tool wrote part of the code, the tests or this description, name the tool and the parts.
Either answer is welcome. The answer tells the reviewer where to look harder.
-->

* [ ] No AI tool wrote any part of this pull request.
* [ ] An AI tool helped: <!-- the tool, and the parts it wrote -->
* [ ] I read every line of this change and can explain it in review.

## Licence

* [ ] This contribution is mine to submit, under the Apache License 2.0 as section 5 of `LICENSE` says.
