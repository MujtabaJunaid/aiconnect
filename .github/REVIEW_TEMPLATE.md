# Review template

A pull request from someone outside the maintainers needs two peer reviews on its latest commit before a maintainer considers it, as [CONTRIBUTING.md](../CONTRIBUTING.md#how-a-pull-request-gets-considered) says. Each reviewer writes one of the two sections below.

1. Click "Details" next to the "Peer review" check of the pull request, or open its "Files changed" tab, click "Review changes", paste your section into the comment and choose "Approve". The bot's comment on the pull request holds both sections with a copy button.
2. Keep the heading exactly as it is written here. The check `Peer review` finds each review by its heading and counts a section only when it holds your own text.
3. Write one section per person. When both sections sit in your review, it still counts for one of them.
4. After a new commit, review it again and approve it again, since an approval of an older commit no longer counts.

Ask for changes in place of approving when the pull request fails a test or breaks a rule of the direction.

## Technical review

<!--
The commit you reviewed.
The commands you ran, such as npm test, npm run lint or npm run e2e, and the lines they printed.
What you tested by hand, on the demo or on a site of your own, and how.
The regressions you looked for and what you found, such as another module, another wire format or the wallet protocol.
-->

## Direction review

<!--
Why merging this pull request matters for where the SDK and the apps are going: what it brings to sites and visitors.
The rule of the direction of the project the pull request follows, by its number in CONTRIBUTING.md.
Your arguments: why the change follows that rule and breaks none of the others.
For a new option or a new public API: who needs it, and why the existing behaviour or an existing message cannot carry it.
For a roadmap step: the issue of the step, and how each part of the change matches its design.
-->
