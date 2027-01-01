# Terminal and shell

## Check network connectivity

Run `cat /sys/network` to inspect automatic configuration and find
the interface ID. With QEMU user networking and an IPv4 lease, try
`ping -4 -c 3 10.0.2.2` to probe the virtual gateway. Use a numeric
IPv6 peer such as `ping -6 -c 3 2001:db8:1::42` on a test network.
Append the interface ID for link-local peers, as in `ping fe80::42%1`.
Without `-c`, press Ctrl+C to stop. See `man ping` for exit codes
and [Network Activity](desktop.md#check-network-activity) for live rates.

## Use symbolic links

Run `ln -s TARGET LINK` in the shell to create a link on writable ext4.
A relative target is interpreted from the link's containing directory.
File access, `cd`, and command execution follow links. Use `rm LINK` to
remove the link while keeping its target. The default interactive PATH searches
`/bin` followed by `/usr/local/bin`. [Link behavior](../architecture/filesystem-layout.md#m28a-native-symbolic-links)

## Inspect file ownership and permissions

Run `acl get PATH` to see the owner UUID and native permissions. Use
`acl set PATH --owner MASK --world MASK` to replace the access policy on your own file.
For example, `acl set script --owner rwxm --world none` makes an owner-only script executable.
Use `acl edit PATH --world none` to clear world permissions while preserving
the other rules.
Use `acl default-file` or `acl default-directory` to set permissions for
future children. A new file inherits its directory default. The built-in
default grants the owner read and write and grants world read. Both receive
metadata access. See `man acl` for rule syntax.

Use `chmod 700 Hello` to give the owner full basic folder rights and clear
world access. Named user and tag rules still apply. Use `chown alice Hello`
to transfer a single item to an enabled local user. Neither command changes
the children of a directory.

Administrator can change the permissions or ownership of a named item
even when its parent is private. Use `runas Administrator chmod 700 /mnt/Files/Hello`
to change the folder permissions without changing its owner. For example, `runas Administrator chown user /mnt/Files/notes.txt`
assigns the file to user. To take ownership as Administrator, use
`runas Administrator chown Administrator /mnt/Files/notes.txt`.
Only Administrator can assign ownership to itself. Mount roots, protected
records and read-only volumes remain excluded.

On a Linux-created file without a native ACL, Administrator `chmod` preserves
the signed-in account when its numeric ID matches the Linux owner. For an
unmapped ordinary Linux owner, assign ownership explicitly with `chown` first.

### Recover a folder on a USB disk

A fresh installation can give the same username a different UUID. Check
the mount and account with `df` and `whoami`. For example, to reclaim
the Hello folder for the live account on a writable secondary USB ext4 disk,
open Terminal and run

```sh
runas Administrator chown -R user /mnt/Files/Hello
```

The long option is `--recurse`. The older `--reclaim` spelling still works.
Check the recipient and absolute paths before running the command.
A trailing slash on a directory is fine. Once Administrator credentials
are accepted, the changes start immediately. The command visits regular
files and directories, skips links and special entries, and refuses multiply
linked files. An error can leave some entries transferred. Check `acl get`
on the folder and its contents. Permissions and quarantine stay in effect.
Do not run untrusted project code just because you now own its files.

Use `/data/shared` to create directories for sharing. On a secondary volume,
owner and tag UUIDs determine access across installations. The optional
virtio-fs export uses the host server's access for its mapped guest identity.
M33 requires a fresh installation on a target running the M32 account format.

## Manage local accounts and tags

Run `passwd` in a foreground Terminal to change your password. The machine
owner can enroll and retire accounts with `useradd USER` and `userdel USER`.
Retirement keeps the home and reserves the login name.

The owner can create a tag with `tag add TAG`, grant membership with
`tag assign TAG USER` and revoke it with `tag unassign TAG USER`. Use
`tag show TAG` to look up the UUID for an ACL rule. For example,
`acl set notes --owner rwm --world none --tag "$(tag show project)" r:none` gives members of
`project` read access to your file.

## Navigate and search from the shell

Use `pushd DIR` to save the current directory and move to DIR, `popd` to
return, and `dirs` to inspect the stack. Plain `cd` continues to change
directories without pushing. To define a session shortcut, run
`alias up='cd ..'` and then `up`. Use `alias` to list definitions and
`unalias up` to remove the shortcut.

Press Tab in Terminal or recovery to complete a command or pathname. A
unique match inserts the escaped spelling. Multiple matches list the
choices and extend the common prefix.

Use `mv SOURCE DESTINATION` for a same-mount move,
`find . -type f -name '*.c'` to locate source files, and
`grep -r -l -F SYMBOL .` to list files containing a literal string.
See `man mv`, `man find` and `man grep` for syntax and exit statuses.

## Use the Toybox applets

Gultall ships `basename`, `dirname`, `which`, `unlink`, `cksum`, `crc32`,
`sha256sum`, `base64`, `strings`, `rev`, `uniq`, and `sort` as external
commands. For example, run `cksum source.c` to record a checksum and byte
count, `sha256sum -c manifest` to verify hashes, or `sort -u names` to
produce a sorted list without duplicates. Run `man COMMAND` for the supported
options. The source release and license are recorded with the port.
[Port sources and notices](../../vendor/toybox/README.md) · [C and Rust compatibility SDK](../development/posix.md)

## Compose Terminal utilities

Use `seq 1 10 | nl | tee numbers.txt` to save a numbered stream while
displaying it. `tr`, `cut`, and `fold` transform or select text in a
pipeline. Inspect a directory with `tree`, check a link with `readlink`
or `realpath`, and use `xxd` to inspect bytes or `diff -u` to compare
edits. `touch` creates a file or updates its timestamps.

Use `whoami` and `id` to see the effective account in a Run As command.
`uptime` reports time since boot, `time` measures elapsed command time,
and `watch` repeats a command until interrupted. `fortune | cowsay`
uses the bundled fortune collection and any local collections. Run
`man COMMAND` for invocation details and supported options.

## Process text and exchange files from Terminal

Use `sed -n '2,5p' file` to select lines, `awk -F : '{print $1}' file`
to select fields, and `expr 3 + 4 '*' 2` to evaluate an expression.
For paths without whitespace, `find source -type f | xargs -n 1 sha256sum`
runs one checksum command per file. Use `xargs -0` with NUL-delimited
input when names contain whitespace.

Create a unified patch with `diff -u old new >change.patch`, then
apply it to a second copy with `patch -i change.patch copy`. Use
`patch -C` to check the hunk context before writing.

```sh
tar -c source | gzip >source.tar.gz
gzip -t source.tar.gz
mkdir restored
gunzip -c source.tar.gz | tar -x -C restored
sha256sum source/file restored/source/file
```

The tar port exchanges ustar files and directories under native ACLs.
Use `man COMMAND` for the supported formats, options, and exit statuses.
[Hosted command implementation and qualification](shell.md)

## Run shell jobs

Append `&` to a command such as `sleep 30 &` to run it in the background.
`jobs` lists job numbers and statuses in the current shell.
`fg %1` gives job 1 the foreground and waits for its status.
`bg %1` resumes a stopped job while the shell retains input.
`wait %1` collects its status without transferring input.
`fg` selects the latest tracked job and `wait` considers tracked jobs in
launch order. Waiting on a stopped job reports 148 and keeps it available to
resume. Completed jobs remain listed until collected. Check the latest status
with `echo $?`.

Press Ctrl+C to interrupt the foreground job and return to the current prompt
with status 130. Ctrl+Z stops the foreground job, including its pipeline
stages, and returns the prompt with status 148. Resume it with `fg` or `bg`.
Background jobs can write output. Their console input is
available once they are brought into the foreground. Each Terminal window has
its own jobs, and closing it terminates those jobs. Recovery uses the same
shell commands. [Shell job stops and resumption](../design/job-control.md)

## Edit and recall shell commands

Use Up and Down to recall commands or Ctrl+R to search backward. In search,
Enter accepts the match for editing and Escape restores the draft.
Ctrl+Left and Ctrl+Right move by word, and Home and End move to the ends of
the edit. At the prompt, Ctrl+C clears the draft. A `> ` prompt asks for
more input after an open quote, trailing backslash, or unfinished pipeline.
Press Escape or Ctrl+C to abandon a continuation.

History follows the shell's startup home and survives a restart when the
user data volume is available. Recovery can recall commands in the current
shell. [History profiles](../../config/README.md#shell-history-profiles)

## Run shell scripts

Write a text file with one command list per line and run
`shell SCRIPT [ARG ...]`. Use `"$@"` to forward arguments with their
original boundaries, including empty arguments. Use `&&` to continue after
success and `||` to continue after failure. In a pipeline, the last stage
supplies the status. Start a script with `#!/bin/shell` to run it directly
as `./SCRIPT [ARG ...]` or by name from PATH. Run `man shell` for the script
grammar or configure a one-shot script for the next normal session.
[Login startup configuration](../../config/README.md#login-startup)

## Remount, shut down, or restart

Run `remount-root` in the owner's interactive shell to enable writes to
the system volume until reboot. The data volume is writable at startup
when mounted. [Filesystem layout](../architecture/filesystem-layout.md#m28c-live-root-remount-and-durability)

Use **Menu → Shutdown** or **Menu → Restart**. In the interactive shell, use
`shutdown` or `reboot`. Both paths ask init to coordinate the transition.
A failed native storage flush leaves the session running and reports an error.
Files in `/tmp` are lost when the machine restarts. The optional host share
retains its host-side durability rules described below.

[Implementation and platform support](../architecture/shutdown.md)
