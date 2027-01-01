Use `chmod MODE PATH...` with three octal digits and an optional leading zero.
For example, `chmod 700 Hello` gives only the owner the basic directory
rights. Each digit combines read (4), write (2) and execute or search (1).
Gultall uses owner and world masks. The middle digit must be zero or
equal to the last. The owner keeps metadata access. World receives metadata
access for a nonzero last digit. The command follows links and preserves
named user and tag rules and directory defaults. See `man acl` for finer control.
Administrator can change these permissions on a private file or directory
on a writable native volume without first taking ownership.
