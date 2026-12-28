# Working in parallel

[GitHub](https://github.com/gultall/gultall) is the home of ongoing development. The historical archive preserves earlier milestone records. Use the active issue, agreed design and [vision](VISION.md) when deciding what to build.

## Branches and commits

Start a focused branch from the current `master` or from a declared prerequisite. Descriptive names such as `storage/nvme-read-recovery` work well. There is no project-wide next milestone or required branch number.

Check the working tree before editing. Preserve other contributors’ work. Make each commit explain a coherent change, including the relevant tests or documentation. Keep corrections as reviewable commits. When work overlaps, coordinate through the issue and recheck the combined behavior after integrating the dependency.

## Commit messages

Whenever possible, follow the [Linux kernel convention](https://docs.kernel.org/process/submitting-patches.html#describe-your-changes). Start the subject with the subsystem and use the imperative mood. Leave a blank line before the body.

```text
subsystem: Briefly describe the change

Explain the problem, why the change is necessary and any
important decisions or tradeoffs.
```

Keep the rationale short and concrete. A USB fix might look like this.

```text
usb: Retry device enumeration after a transient reset failure

Some devices need extra time to respond after a port reset.
A single timeout leaves them unavailable until the user reconnects
them. Retry enumeration a bounded number of times so that a device
that never responds still fails promptly.

Fixes #123
```

Use `Fixes #123` when the change fully resolves the issue. [GitHub closes the issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) when the commit lands on the default branch. Use `Refs #123` for related work that leaves the issue open.

## Review and acceptance

The pull request records the outcome, base and head revisions, decisions, tests, remaining gaps and links to related issues. Significant design choices belong in [design records](docs/design/README.md). Update the current guides with the implementation.

An independent reviewer reports findings against the reviewed revision. The author addresses them on the same branch. Recheck changes made since review, including conflict resolutions. Record material follow-ups as issues, with dependencies where relevant.

The founder retains final authority. Publication on the development branch `master` communicates acceptance. A release is a separate decision. Individual contributions need no milestone tags, handoff files, acceptance commits or archived test logs.

An agent working locally should respect the scope of the assignment. Permission to implement, critique or review carries no implied authority to post messages, push branches, merge, tag or publish a release. Follow the user’s existing authorization for those actions.
