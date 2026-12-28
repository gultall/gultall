# Design records

These documents explain decisions and alternatives at the time they were written. Milestone labels, proposals and evidence references describe that history. Use the [architecture guide](../architecture/README.md) for current interfaces and the [roadmap](https://github.com/gultall/gultall/issues?q=is%3Aissue%20label%3Aroadmap) for future work.

## Kernel and memory

- [Foundations](foundations.md), [hardware discovery](hardware-discovery.md), [physical memory](physical-memory.md), [kernel allocator](kernel-allocator.md)
- [Virtual memory](virtual-memory.md), [demand paging](demand-paging.md), [file mappings](file-mappings.md), [shared mappings](shared-mappings.md)
- [Mutexes](mutexes.md), [shared synchronization](shared-synchronization.md), [messages](messages.md), [handle transfer](handle-transfer.md), [command ports](command-ports.md)

## Storage and programs

- [Block devices](block-devices.md), [RAM filesystem](ramfs.md), [read-only ext4](read-only-ext4.md), [ext4 durability](ext4-durability.md)
- [Filesystem clients](filesystem-clients.md), [file authority](file-authority.md), [executable loading](executable-loading.md), [dynamic loading](dynamic-loading.md)
- [Shell](shell.md), [job control](job-control.md), [sessions](sessions.md), [Administrator](administrator.md), [service authority](service-authority.md)

## Desktop and applications

- [Desktop](desktop.md), [device input](device-input.md), [clipboard](clipboard.md), [drag and drop](drag-and-drop.md), [file associations](file-associations.md)
- [Editor history](editor-history.md), [Markdown preview](markdown-preview.md), [resource monitor](resource-monitor.md), [crash history](crash-history.md)
- [App Studio product specification](app-studio.md) and [proposed architecture](app-studio-architecture.md)
