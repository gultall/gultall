# Welcome to Gultall

Gultall is two things. It is an x86-64 desktop operating system. It can boot on QEMU, VMware Workstation, VirtualBox and at least two specific configurations of Lenovo ThinkPad hardware.

![Gultall running on a Lenovo ThinkPad P16 Gen 2 with System Properties open over the Riverbend wallpaper](docs/screenshots/thinkpad-system.png)

[Getting started](#getting-started) · [Documentation](docs/README.md) · [Screenshots](docs/screenshots/README.md) · [Roadmap](https://github.com/gultall/gultall/milestones) · [Contributing](CONTRIBUTING.md)

Gultall is also an experiment in agentic engineering. As a full-time engineering manager, I realized that the way software is developed was rapidly changing before my eyes, and that in order to be the best possible leader for my team, I needed to understand the tools from the vantage point of someone using them to build software. So, I picked a project I was interested in, and I set off to use AI to build it.

I wrote an operating system in the before times when all code was handcrafted. It was called [Puppy](https://github.com/egranata/puppy). I spent over a year's worth of nights and weekends writing it, and as you can tell, I never got to SMP, to USB, or to any filesystem better than FAT32, among others. Some of it was intentional. Some of it was the limitation of what one person with limited time could achieve.

With more years of experience under my belt, and the assistance of advanced AI models, I decided to set a more ambitious goal for Gultall. I wanted both to build a more interesting operating system and see how far I could take AI.

## How did it go?

The operating system you see here is the result of over two months of nights and weekends prompting agents, flashing USB sticks, and taking pictures of ThinkPad displays with error messages.

In my first attempt, I set the agents up to create horizontal milestones (i.e. "create the security subsystem", "create the VFS", ...). This failed quite rapidly. By the time I reached the first integration point where I could boot something concrete and use it, the agent had implemented a system with abstract file-system views based on privilege levels, a shell that didn't quite let you run programs, and an inscrutable command language. I tried to salvage that work. The agent spent an entire day fixing it, only to get nowhere close.

I figured part of the problem was that I had more requirements in mind than I had given the agents, so they filled in the blanks and I didn't have actual oversight until too late in the project.

So, I set off to do something else.

I crafted a [vision](VISION.md) around what I thought the ultimate product would be. And then the agent and I went through an interview loop where we discussed the vision as a team. Ultimately, from the vision and our discussion, the agent crafted a set of milestones. I made it a requirement that each milestone should be something actionable, user-visible, almost "tactile" and that the OS should boot on hardware very early on.

This was for three reasons:

- what fun is it to build an OS if it only runs in QEMU?
- hardware is finicky, unlike the emulator, and the agent would have to work harder to meet the requirements of a real modern computer;
- the agent could read QEMU source code and tailor its behavior precisely to it, but it couldn't directly poke at the ThinkPad, and had to rely on specified behavior, error messages, and equivalent behaviors on Linux.

I also split the agents into an [implement](IMPL_AGENT.md) agent, a [review](REVIEW_AGENT.md) agent and a [fixup](FIXUP_AGENT.md) agent, each with different incentives and goals. The job of the implementation agent was to take the next milestone and implement it. The review agent was to take the project's vision, the milestone definition, and review the implementation.

At some point, I added an instruction that the review agent could generate its own test cases, and if they failed, it was to hand off not a reproducible script, but a human-readable description of the scenario that failed. This was effective.

The fixup agent’s job should be pretty obvious. Fix the bugs the reviewer found. This established a loop of `implement -> review -> fixup -> review -> fixup -> ...`. I spent a lot of time in that loop.

At some point, my son became interested in the project and he began helping me with testing. He found a lot of bugs. It turns out a ThinkPad doesn't take it kindly when you smash keys repeatedly. And then he asked me to build a lot of games. So I did. It made the whole project more fun. I had a customer who didn't enjoy hearing the word "bug". A five-year-old has no model of a computer outside of his interactions with it, and in a way this made the entire thing more honest and more real. The agents didn't just have to please me on a machine they had no access to, but also a child who just wanted to make sand and drive cars.

For the key milestones, the ones establishing new capabilities, I set up architecture reviews, where the agent and I would iterate on a design until satisfied, and only then implement. I set up an agent for this too, called [critique](CRITIQUE_AGENT.md). For simpler milestones, I let the agent implement to my specification, and then corrected it. It turns out this stuff is harder than `make no mistakes`. Who knew?

Every once in a while, I ran into OpenAI's Daybreak, where the agent would convince itself the bugs are naughty and must not be discussed. I found that especially amusing as they were bugs of the agent's own making. Sometimes, I used another model, sometimes I worked around it. Your mileage here may vary.

I work for Google, but not in the Gemini org, and I have no special access outside of work. As for OpenAI, I subscribe to ChatGPT, but I have no special access or relationship with them beyond being a customer. I do not subscribe to or make use of Claude models.

I wrote not a single line of this code, and my review was limited to sporadically scrolling and glancing through files I was curious about. When I found warts, I launched an agent and guided it to fix them. When I was unhappy with something, I had good luck asking the agent to compare its proposal or its work to other operating systems, and then guiding it to see how its ways were lazy, or sloppy, or just outright suboptimal. I am sure there are more landmines hiding in there.

## What did I learn?

On a positive note, I was surprised by how much more I could do with agents in about two months than I had done by hand in a year and then some. And my life was busier this time around. Sometimes, I would just think of an idea, like that I enjoy hovering over a taskbar entry in Cinnamon and seeing a preview of the window, and a day later I would have it working in Gultall.

On a less positive note, the agents seem to have learned how to program from humans, and love to take shortcuts and hardcode things. Sometimes, five days later, an agent would drop a sentence that "smells" funny, and I would probe a bit, and discover the agent had done some terrible hack. Or the agent would suggest taking an implementation shortcut, and I would then probe around a bit, and the agent would realize the shortcut would make the entire capability useless.

Sometimes, I built specific things just so I could test specific abilities. Scopa is there because I wanted to see if I could get the cards to animate fast. And because, like every good Neapolitan, I like the game. I spent time on battery life to see how close I could get to Linux on the same hardware. Turns out, not very, but I got some improvements along the way.

If your main interest is how a human kept typing instructions to an agent until an operating system came out at the end, I saved a snapshot of the project in [gultall/history](https://github.com/gultall/history). It contains a selection of milestone plans, agent instructions, design documents, reviews and corrections. I didn't save a complete transcript there.

I think these tools work better the more experienced you are. It helps to know how to articulate precisely what you want, where the problems are likely to be and where to poke in depth. Someone put it to me as, "I don't care if they take a shortcut, I will catch them when the shortcut becomes untenable two requirements down the line". Maybe so.

## What is this?

Overall, I don't dislike the operating system the agents and I built together. It is a functional, modern operating system that went well above what I did in my previous attempt. Compared to my old Puppy, Gultall comes a lot closer to being a realistic operating system.

| Area                                          | What Gultall supports                                                                                                                                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Kernel](docs/architecture/README.md)         | Multiple processors, threads, virtual memory and interprocess communication through messages and handles                                                                                                                   |
| [Hardware](docs/getting-started/thinkpads.md) | UEFI boot, NVMe drives, USB storage, keyboards, mice and ThinkPad pointing devices                                                                                                                                         |
| [Files and accounts](docs/using/shell.md)     | Writable ext4 filesystems, symbolic links, multiple users and access rules for users and tags                                                                                                                              |
| [Desktop](docs/using/desktop.md)              | Window management, taskbar previews, clipboard, configurable backgrounds and screenshots                                                                                                                                   |
| [Apps](docs/using/README.md)                  | File Manager, Terminal, Editor, Resource Monitor, PDF Viewer, Paint and games                                                                                                                                              |
| [Tools](docs/development/README.md)           | Native C and C++ development with [Clang and LLD](docs/development/native-toolchain.md), plus [MicroPython](docs/development/micropython.md), [Lua](docs/development/lua.md) and [JavaScript](docs/development/quickjs.md) |

![A MicroPython script open in Editor and running in Terminal alongside File Manager, Resource Monitor and Minesweeper on a ThinkPad P16 Gen 2](docs/screenshots/thinkpad-apps.png)

Despite all that, it's not done. It doesn't [go online](https://github.com/gultall/gultall/milestone/3). It doesn't [play a single sound](https://github.com/gultall/gultall/milestone/5). I have [milestones](https://github.com/gultall/gultall/milestones) planned for these things and others.

In terms of UI, it resembles classic Windows, because of course it does. Even on my 2026 Fedora Linux install, I run Cinnamon because it closely resembles classic Windows. I find that model of user interface clear, unobtrusive, and convenient. So I built something that looks like it.

I also built a kernel that looks something like Windows NT, but with a UNIX-style filesystem. Sorry, drive letters are suboptimal, and a tree-like filesystem just makes more sense.

On the other hand, I never quite liked classic user-group-world permissions, so I added "tags" as a replacement for groups, and made permissions owner-tags-world. You can also set rules for individual users. Yes, it's closer to Windows NT's groups.

The kernel thinks in terms of objects and capabilities, instead of file descriptors. The C library imposes a POSIX-like view to make it easier to port programs. That's intentional, and it means I could get Clang and others ported relatively easily (although I am sure the agent that got it done may feel differently about the effort).

I made it so that commands can opt into declarative-style argument parsing and the same metadata can feed into a `man` page. That seemed useful and convenient. It's loosely inspired by Mac OS and its resource forks. Gultall's Flurry screensaver takes its inspiration from the one on Mac OS X.

I basically set out to learn agentic development by building the operating system that I would like to use. The result is Gultall. And, in case you're wondering - Gultall is Swedish for "ponderosa pine".

## Getting Started

The easiest way to try Gultall is in [QEMU](docs/getting-started/qemu.md) on an x86-64 Linux machine with KVM. You can leave your physical disks alone.

1. Start with the [Fedora and Ubuntu walkthrough](docs/getting-started/linux.md) to clone the repository, install dependencies and check KVM access. For other Linux distributions, see the [build requirements](docs/getting-started/building.md).

2. From the repository root, run the following in Bash. The first build takes a while because it also builds the compiler that runs inside Gultall.

   ```bash
   source tools/setup/env.sh
   just build
   just run
   ```

3. Switch to the **second display** in QEMU. Open **Menu → Terminal** and run `fetch` to see the system summary. Run `shutdown` when you're done.

Use `just run` to return to the same disk. **Running `just build` again replaces the disk, including your saved files.**

You can also boot the image in [VirtualBox](docs/getting-started/virtualbox.md) or [VMware Workstation](docs/getting-started/vmware.md).

To boot from USB on a ThinkPad or other compatible hardware, follow the [USB preparation steps](docs/getting-started/thinkpads.md#prepare-a-usb-drive-on-linux). **Both commands below erase the entire selected USB drive.** Replace `/dev/sdX` with the whole USB device after checking its identity and unmounting its partitions. Choose one command.

- `just flash-image /dev/sdX build/gultall-system.img` writes the image you already built.
- `just flash /dev/sdX` rebuilds the system image first, replacing the local disk and its saved files, then writes the new image to USB.

Check the device details before confirming the write. Once verification finishes, use your machine's boot menu to select the UEFI USB entry.

See the [documentation](docs/README.md) for more, including [boot troubleshooting](docs/getting-started/troubleshooting.md).

## Governance

I am posting it on GitHub because, first of all, why not? And second, I think it's usable enough that someone else may like it and want to test it out, improve it, run on their hardware, or in a VM, or just maybe think I had a good idea or two along the way and be inspired. I am not quite done yet. I have more things I want to do, but I think there is enough OS here that it's now not so embarrassing to just do them in the open.

This is not the right place to tell me how much you hate AI. There are great places for that discussion. This project is not one of them.

For contributions, I remain the founder and benevolent dictator for life of the project. That means everyone is welcome to participate, but I remain the ultimate decider of what lands and what doesn't. See [Contributing to Gultall](CONTRIBUTING.md) for how to propose a feature, report a hardware problem or submit a patch.

I have tested the OS on the machines I had available. I made it a goal that the agents should not hardcode my local configuration (which they tried), but honor specifications and configurations. If it boots on your machine, wonderful! Let me know. If it doesn't, I would love to hear how it went wrong. I want to make it work for you.

## Legalities

This is licensed under the [Apache License 2.0](LICENSE). It includes [third-party products](vendor/), which are licensed under their respective licenses. The system image includes license notices in `/usr/share/licenses/`.
