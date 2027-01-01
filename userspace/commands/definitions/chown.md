Use `chown USER PATH...` to transfer each named item to an enabled local
account. The current owner or an authorized Administrator can transfer
ownership. Named rules, permissions and defaults stay in place. Ordinary
transfer follows links and leaves children alone. Administrator can reach
a known path through private directories on writable native volumes.
Use `runas Administrator chown user /mnt/Files/notes.txt` to assign a
file to user. Only Administrator can name itself as the new owner.
Read-only volumes, mount roots and protected namespaces remain excluded.

Use `runas Administrator chown -R user /mnt/Files/Hello/` to change
ownership of the folder and its contents on writable secondary USB ext4
media. Supply absolute paths. A regular file is processed once. The option
may appear before or immediately after the recipient. Both `--recurse`
and the older `--reclaim` spelling work. Changes begin immediately after
authorization. Recursion excludes mount roots, system and primary data
volumes. It skips links and special entries and stops on multiply linked
regular files. Completed transfers remain if an error interrupts recovery.
Use `acl get PATH` to inspect the result. Ownership does not clear quarantine.
