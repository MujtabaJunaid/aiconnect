# AGENTS.md

Read this before you change the code of AI Connect or open a pull request for it.

## The rule for pull requests

A pull request from someone outside the maintainers is not considered until two people other than its author approved its latest commit with a GitHub "Approve" review: one technical review that says what was run and tested, and one direction review that names the rule of the direction it follows, with arguments. A maintainer then reviews it and decides. A new commit needs both approvals again. [CONTRIBUTING.md](CONTRIBUTING.md#how-a-pull-request-gets-considered) states the rule in full.

## Before you write code

1. Read [the direction of the project](CONTRIBUTING.md#direction-of-the-project) and check the change follows one of its rules and breaks none. In short: no option for normal behaviour, no new public API for a rare case, a fix where the bug starts, accept what apps may legitimately send, a guard changes only for a leak a real model produced, and a roadmap step follows its design exactly.
2. A change of behaviour or a new feature needs an issue a maintainer accepted first.
3. Follow [the rules the code follows](CONTRIBUTING.md#rules-the-code-follows) and run the commands of the CI table there: `npm audit --audit-level=high`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`.
4. Fill every section of the [pull request template](.github/PULL_REQUEST_TEMPLATE.md), including the AI assistance section.

## When you review a pull request

Write your review from the [review template](.github/REVIEW_TEMPLATE.md), keep its heading, and choose "Approve" only on the latest commit. A technical review says which commands you ran and what you tested by hand. A direction review names the rule by its number and gives the arguments.
