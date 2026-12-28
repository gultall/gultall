Launch an App Studio package by its own path, for example
`./Notes "my file"`. The kernel starts rad-runner with a read-only
snapshot. Direct invocation cannot supply this snapshot. No filename
extension is required. The caller needs read and execute permission.
Quarantined programs cannot run.

The launcher supports package format 1 and runtime API 1. It preserves
arguments, streams, working directory and application exit status.
Invalid packages and unhandled exceptions report errors on stderr and
return status 1.
