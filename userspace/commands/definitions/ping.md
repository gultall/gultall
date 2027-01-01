Send one ICMP Echo Request at a time to a numeric unicast address.
The address selects the protocol unless you specify **-4** or **-6**.
For a link-local IPv6 address, append **%** and the interface ID
from `cat /sys/network`.

    ping -4 -c 3 192.0.2.42
    ping -6 -c 3 2001:db8:1::42
    ping fe80::42%1

Probes start at least a second apart. Each has three seconds for
neighbor resolution and a reply. Output shows the peer, sequence,
remaining TTL or hop limit and round-trip time from transmission.
Use **-c** with a positive count to finish with a loss summary.
Otherwise press Ctrl+C to stop. The shell reports 130 on interruption.

Exit status is 0 for any reply, 1 for total loss and 2 for an invalid
command or a local error. Probing requires NETWORK_ECHO in an active
signed-in session.
