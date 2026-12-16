# Contributing to Karakeep

Thanks for your interest in Karakeep. Please read this before opening a pull request. PRs that don't follow it get closed without review.

## Why the rules are strict

Karakeep maintainers have limited time. Reviewing a large PR often takes longer than writing the change from scratch. We only accept PRs from Karakeep users who faced a particular problem and care enough about getting it fixed. We appreciate everyone who's trying to help, but the best way to help in the LLM era is with detailed bug reports, rather than code contributions.

## Asking questions

Use the GitHub Discussions Q&A section. Search existing discussions first, and if your question isn't answered, open a new one with a clear title.

## Reporting bugs

A good bug report helps us more than a fix does. Once we can reproduce a bug, fixing it is usually the quick part. If you're deciding between writing a fix and writing a detailed report, write the report. Include exact steps to reproduce, your Karakeep version and how you run it, plus logs, screenshots or a sample URL if relevant.

## Suggesting features

* If a similar request exists, upvote it instead of opening a new one. Votes help us prioritize.
* Otherwise, open an issue with the feature request template.
* New requests start as `status/untriaged`. Approved ones get `status/approved` and a priority. The rest go to `status/icebox` until there's enough interest.

Please don't open a PR for a feature unless a maintainer asked for one on the issue. A change to how Karakeep behaves is a feature, even if the PR calls it a fix. Open an issue and we'll build it if we accept it.

## Pull requests

We review PRs as time allows and may close any PR that doesn't fit the project, even if it follows these rules.

### What we accept

Unless you're a vouched contributor (see below), we only consider a PR if all of these are true:

* **It fixes a bug you hit on your own Karakeep instance.** Tell us how you run Karakeep and how you ran into the bug.
* **It links an issue.** Open one first if none exists.
* **It's small and does one thing.** As a rule of thumb, under ~200 changed lines, not counting tests and generated files. No refactors, cleanups or dependency changes on the side.

Typo and docs fixes are exempt from these.

### Proof that it works

We close PRs that miss these right away.

* **Every PR** needs to say how you tested it, on your instance or the dev environment, and what you saw. "Tests pass" is not evidence.
* **UI changes** (web, browser extension or mobile) need before and after screenshots, or a screen recording showing the change working.
* **Mobile app changes** need testing on both iOS and Android, with screenshots or a recording from each.

### Vouched contributors

We keep a list of contributors we know and trust in [`.github/VOUCHED.td`](.github/VOUCHED.td). If you're on it, the size and bug-fix limits above relax. Larger fixes are fine, and you can work on an approved feature after agreeing on the approach with a maintainer in the issue or on Discord.

A maintainer adds you to the list, usually after you've had a few good PRs merged. Please don't ask to be added.

### Getting set up

* Read the [development documentation](https://docs.karakeep.com/Development/setup).
* Ask in the #development channel on the [Karakeep Discord](https://discord.com/invite/NrgeYywsFh) if you get stuck.

## LLMs

Using LLMs is fine. We use them too. You're still the author: you must run the change yourself and answer review comments in your own words. If your only contribution would be a prompt, open an issue instead. We can run the prompt ourselves.

## Blocked accounts

We block accounts that use bots or autonomous agents to respond to issues or comments. Blocked accounts are denounced in [`.github/VOUCHED.td`](.github/VOUCHED.td), and anything they open gets closed right away.
