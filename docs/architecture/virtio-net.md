# Virtio-net on QEMU

The [driver](../../kernel/src/drivers/network/virtio_net.rs) supports one modern PCI function with ID `1af4:1041` and MTU 1500. See [QEMU profiles](../getting-started/qemu.md#attach-a-network). The shared virtio transport requires a virtual CPU and VERSION_1 and rejects ACCESS_PLATFORM. The driver negotiates MAC and optional STATUS. It checks the unicast MAC and reads carrier across a stable configuration generation. Without STATUS, carrier is unknown and both families can run.

The worker owns split RX queue 0 and TX queue 1. Each has up to 16 single-page buffers plus three pages for the ring, at most 38 DMA pages in all. Each slot has a 12-byte modern header and room for 1514 bytes of Ethernet data. TX zeroes padding up to the 60-byte minimum frame length. Only a completed descriptor makes its buffer available for reuse. The driver rejects excess used-index advances, invalid or duplicate slot IDs and invalid completion lengths.

Both queues and configuration changes share MSI-X entry zero. The interrupt handler masks the entry and wakes the worker. The worker yields after a bounded batch and arms the earliest protocol or TX watchdog deadline. Before parking, it registers under the event lock, unmasks interrupts and checks pending events, used indices, device status, configuration generation and the clock again. An idle device with no deadline needs no polling.

A malformed completion, reset request, unexpected MAC change or five-second TX stall faults the device. The worker masks the interrupt, disables bus mastering and withdraws network state. Reset has a 100 ms deadline. Only a completed reset allows DMA pages to be released. On failure the worker quarantines them until reboot. The published vector and mask register remain valid for late interrupts.

## Protocol worker

The [kernel stack](../../kernel/src/network/mod.rs) owns interface 1 for
the boot. It alternates which family runs its timers first. RX leaves
two TX slots for timer work on a full-depth queue. The worker arms its
earliest network or transport deadline and sleeps when idle.

IPv4 uses DHCP, three ARP probes and a final observation interval before
publishing a lease. The timer follows the successful transmission of each
probe. The client renews by unicast and rebinds by broadcast. The lease
clock starts at the first successful REQUEST for the exchange. This
includes probing time and excludes time spent waiting for an OFFER. A conflict, NAK or expiration withdraws the
address and routes. The client keeps sixteen ARP entries and reports up to
three DNS servers. It accepts only unfragmented 20-byte IPv4 headers,
ICMP echo and DHCP traffic.

IPv6 generates a random link-local identifier, runs duplicate address
detection and solicits routers. Prefix and router lifetimes are independent.
SLAAC can coexist with a managed DHCPv6 address. The client measures
DHCPv6 address and renewal lifetimes from receipt of the Reply. Time
spent finding a server contributes only to the Elapsed Time option.
If no router responds, the client tries stateful DHCPv6. A late router
advertisement with only the other-configuration flag switches that
fallback discovery to an Information-request for DNS. Explicit managed
discovery and bound leases continue uninterrupted. The fixed per-interface
budget allows four autonomous addresses, one IA_NA address, two routers,
four prefix entries, four DNS entries and eight neighbors. Both families
can retain one incoming unicast echo request apiece while resolving the
return hop. They release the RX buffer before waiting.

## Probe and teardown ordering

[Call 77](syscalls.md#call-77--icmp-echo) queues a copied destination,
sequence, kernel nonce and absolute deadline. The sixteen slots match the
maximum TX depth. Each request shares a fallibly allocated completion
with the caller. A single short IRQ-safe lock protects mailbox slots,
budget admission and the final TX decision. The caller stays in its
kernel continuation until it observes completion or removes its own
slot. The worker never takes a task reference outside the lock. It
detaches the slot and claims the wake before unlocking and publishing
the batch. A caller stopped by job control can collect its result later
without holding a slot.

The worker checks process cancellation, session activity, time, source
and next hop before submission. Session closure and process cancellation
take the same gate while setting their terminal state. Down transitions
synchronously retire every slot and replace both protocol states before
processing more work. No request spans a down transition. Already posted
TX remains device-owned. An unrelated or late reply cannot complete a
new request with a different nonce. Events and worker registration use a
separate interrupt lock. Producers signal after releasing the mailbox.
The pending bit and the final recheck before parking close the gap.

## Observation

Opening `/sys/network` captures a version 2 JSON document. The interface
array is empty without a NIC. Each record includes boot-local identity,
MAC, nullable carrier, monotonic sample time in nanoseconds, per-family
configuration and errors, device error and cumulative traffic counters.
Tentative addresses remain private. IPv4 lease fields are absent before
binding. IPv6 lists usable addresses by origin, on-link prefixes, routers
and DNS servers. A null lifetime denotes no expiration. The worker
publishes a copy under a separate lock. Formatting and user copies run
outside it, and short reads consume the same document. Byte counters
include Ethernet headers and padding, excluding FCS and virtio headers.
TX counts completed descriptors. Reading requires ordinary VFS access
and never initiates network traffic.
