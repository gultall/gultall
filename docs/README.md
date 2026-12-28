# Gultall documentation

[Project overview](../README.md) · [Vision](../VISION.md)

## Get to a desktop

Starting from a clean host? Follow [Fedora and Ubuntu setup](getting-started/linux.md).

[Build the system disk](getting-started/building.md) once, then choose a platform.

| Platform | How to boot |
| --- | --- |
| [QEMU with KVM](getting-started/qemu.md) | Run the raw disk with the project launcher. |
| [VirtualBox](getting-started/virtualbox.md) | Convert to VDI and create an EFI machine with VBoxManage. |
| [VMware Workstation](getting-started/vmware.md) | Convert to VMDK and open the supplied VMX. |
| [ThinkPad P16 Gen 2 or P16s Gen 4 AMD](getting-started/thinkpads.md) | Check the hardware profile before writing a USB drive. |

The live disk includes the desktop and developer tools. [Installing to another disk](getting-started/installing.md) is optional. See [boot troubleshooting](getting-started/troubleshooting.md) if startup stops.

## Choose a task

- **Use the system** — [Desktop and applications](using/README.md), [shell commands](using/shell.md), [share a host directory](getting-started/host-sharing.md), [screenshots](screenshots/README.md).
- **Write software** — [First program](development/applications.md), [languages and application APIs](development/README.md).
- **Change the OS** — [Source tree](development/source-tree.md), [architecture and interfaces](architecture/README.md), [testing](testing/README.md).
- **Understand a decision** — [Project vision](../VISION.md), [design records](design/README.md), [roadmap proposals](https://github.com/gultall/gultall/issues?q=is%3Aissue%20label%3Aroadmap).

Use the guides for current procedures. A milestone number in a design record identifies the context in which the decision was made.
