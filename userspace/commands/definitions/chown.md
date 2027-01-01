Use `chown USER PATH...` to transfer each named item to an enabled local
account. The current owner or an authorized Administrator can transfer
ownership. Named rules, permissions and defaults stay in place. Ordinary
transfer follows links and leaves children alone. Administrator can reach
a known path through private directories on writable native volumes.
Use `runas Administrator chown user /mnt/Files/notes.txt` to assign a
file to user. Only Administrator can name itself as the new owner.
Read-only volumes, mount roots and protected namespaces remain excluded.

The options `-R` and `--recurse` are equivalent. The older `--reclaim` spelling
also works. To reclaim a folder left by another installation on writable USB ext4 media,
use `runas Administrator chown -R user /mnt/Files/Hello`. Substitute
the recipient and the absolute folder path. Check both before typing
`reclaim` and pressing Enter in Terminal. Use the exact path without a
trailing slash. Recovery excludes mount roots, system and primary data
volumes. It skips links and special entries and stops on multiply linked
regular files. Completed transfers remain if an error interrupts recovery.
Use `acl get PATH` to inspect the result. Ownership does not clear quarantine.
