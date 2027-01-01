Use `chown USER PATH...` to transfer each named item to an enabled local
account. The current owner or an authorized Administrator can transfer
ownership. Named rules, permissions and defaults stay in place. Ordinary
transfer follows links and leaves children alone.

To reclaim a folder left by another installation on writable USB ext4 media,
use `runas Administrator chown --reclaim user /mnt/Files/Hello`. Substitute
the recipient and the absolute folder path. Check both before typing
`reclaim` and pressing Enter in Terminal. Use the exact path without a
trailing slash. Recovery excludes mount roots, system and primary data
volumes. It skips links and special entries and stops on multiply linked
regular files. Completed transfers remain if an error interrupts recovery.
Use `acl get PATH` to inspect the result. Ownership does not clear quarantine.
