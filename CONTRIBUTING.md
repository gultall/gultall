# Contributing to Gultall

Gultall is both a desktop OS and a way to use artificial intelligence tools to develop one.

It is managed by its founder and benevolent dictator for life, who maintains control over what goes into the OS. Everyone is welcome to contribute to Gultall. The founder ultimately decides what is accepted and what is not.

Contributions can take many forms: send a patch, make a proposal, report a bug, and more.

## Where to start

Start from a goal. What are you trying to do? You can look for open [issues](https://github.com/gultall/gultall/issues) and [roadmap](https://github.com/gultall/gultall/issues?q=is%3Aissue%20label%3Aroadmap) entries, or you can come up with your own idea.

The open entries describe the founder's current interests, which are subject to change.

Given that Gultall is largely developed by AI agents, a proposal is usually the most useful contribution. If you have a great idea to make Gultall better, I want to hear about it.

## Proposals

[Open a proposal](https://github.com/gultall/gultall/issues/new?template=proposal.md) on GitHub. You can propose a feature without committing to implement it.

The more specific, the better. Tell me what you're looking for, why it's valuable to add, and how you would define "success" for it. Telling me you want "themes" is not especially helpful. Telling me you think the color of buttons, title bars, and the background of windows should be editable makes it a lot more concrete. It's OK to tell me you have an idea, but you're not sure of the details. We can work through the details together.

If you’re proposing infrastructure work, explain which agreed goal it helps us reach and how we’ll know it helped.

## Bugs

Bugs are always welcome. File them liberally. If something doesn't work right, or at all, or you tried something and were surprised, it's likely a bug. [File it](https://github.com/gultall/gultall/issues/new?template=bug_report.md).

Tell me what you tried, what you expected and what happened instead. If you can reproduce it, include the steps. The Gultall revision, machine or VM configuration and a screenshot or photo of the screen all help. Remove personal information and serial numbers before posting. If you only have part of the story, file it anyway.

## Patches

Code contributions can be written by hand, by AI agents or by any combination of the two. I care about the outcomes. Does it work? Is it tested? Is it fast enough? Does it preserve existing behavior? Does it fit the project's [vision](VISION.md)?

That said, given that implementation is becoming relatively inexpensive, patches are a lot less useful. I'd rather get a detailed bug report or a well-scoped proposal.

The one exception is hardware. I have a limited set of machines, disks, phones, keyboards, …

If you have a piece of hardware that doesn't work with Gultall, a patch becomes a lot more useful. I don't have access to your hardware. You do. If you have a patch and it makes things work, that's immensely valuable. Even a spec sheet is no replacement for actually having the thing and testing it.

If you're going to send me a patch, use GitHub's pull request mechanism. See the [Git workflow](git_for_gultall.md) for branch naming, commit messages and review expectations. Expect that I may review the code, by hand or agentically, and send you feedback.

Run `just test` for the host tests. Use `just test --list` to see the available suites, then follow the [testing guide](tools/TESTING.md) to run the ones relevant to your change. Verify that existing behavior still works. For hardware changes, test on the affected machine and include the device details and what you observed. Report what you actually ran, the results and any remaining gaps.

If you're using an agent to develop your change, point it to this document and encourage it to use the [skills](.agents/skills/) baked into this project. These should work across agents and models. If they don't, file a bug.

If a new dependency is needed, identify its origin, version and distribution terms.
