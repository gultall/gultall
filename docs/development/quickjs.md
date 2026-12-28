# QuickJS on Gultall

The [developer source pins](../../config/toolchains/developer/sources.json)
identify the QuickJS 2026-06-04 release by URL and SHA-256. The standard
image installs `/bin/qjs`, `/usr/include/quickjs.h`, `/usr/lib/libquickjs.a`
and the upstream MIT license at `/usr/share/licenses/developer/quickjs`.
See [the command manual](../../userspace/commands/definitions/qjs.md) for
examples, supported imports and omitted Unix facilities.

## Runtime and shell

The [build helper](../../tools/toolchain/quickjs_port.py) links upstream QuickJS,
Unicode, regular expression, decimal conversion and utility sources into
the SDK. The [Gultall shell](../../userspace/commands/hosted/qjs.c) adds the
upstream standard module and module loader. The shell uses the hosted
line editor in Terminal. Pipes and redirected input use ordinary mlibc
streams. Batch input is fully read before execution, including on pipes.
A failed read aborts execution. Scripts inherit the interpreter process's
working directory, environment and file permissions. Cancellation belongs
to the shell's process control.

The [port patch](../../config/toolchains/developer/quickjs-gultall.patch)
records allocation sizes in aligned prefixes because the Gultall mlibc
configuration omits `malloc_usable_size`. This keeps runtime memory and
garbage collection accounting available. A module that still awaits a
promise after the last runnable job reports an error. The default shell mode has no
external event sources that could wake it.

## Native embedding

The SDK exposes the QuickJS engine. Each host owns its runtime and
contexts and supplies the callbacks and modules it needs. Keep each
runtime on one thread at a time. Release owned values before freeing the
context, then free the runtime. A host calling `JS_Call` owns the result
and keeps ownership of the function and arguments. On `JS_EXCEPTION`,
retrieve the exception with `JS_GetException` and release that value after
reading its diagnostics. Supply a source filename to `JS_Eval`, including
for in-memory source.

The default interpreter stack budget in the SDK is 32 KiB to leave room
on the default 64 KiB hosted stack for startup and native frames. Hosts
needing deeper recursion should reserve a larger stack at link time and
set the budget to fit available space. The shell reserves 2 MiB of
demand-paged user stack and permits QuickJS to use 1 MiB.

## Guest checks

After building the image run `just test interpreters --only quickjs`.
The [guest fixtures](../../tools/fixtures/interpreters/quickjs) cover file I/O,
arguments, imports, jobs, recursion checks, script errors and shell input.
The [native host](../../tools/fixtures/interpreters/quickjs/qjs-host.c) builds with
`clang qjs-host.c -lquickjs -o qjs-host` inside Gultall. It looks up
`onClick`, passes three event objects and catches the second call's
exception at `handlers.js:2`. The final call verifies recovery in the
same context.

## Application dispatch

`qjs --app` and native GUI hosts share [qjs_app.h](../../userspace/libraries/qjs_app.h)
and `-lqjs_app -lquickjs`. Use a fresh runtime and context, set up the
loader and globals, compile the entry with `JS_EVAL_TYPE_MODULE |
JS_EVAL_FLAG_COMPILE_ONLY` and pass ownership to `qjs_app_run`. Supply the
module filename when compiling, including for imported modules. A result
of -1 leaves a pending exception for the caller to format before context
destruction. The shell prints the original JS stack including the filename
and line of a throwing handler. Mapping emitted JS back to TypeScript
belongs to the compiler and package integration.

The UI thread runs up to 32 promise jobs per turn, polls a bounded batch
of native events and visits each of 256 work slots at most once. This gives
ready timers and completions a turn even when a promise keeps rescheduling
itself. A long synchronous handler can still block the thread. An async
handler yields at suspension and another event may then enter the same
peer. An uncaught callback exception or unhandled rejection at the end of
a job checkpoint fails the run. A pending entry without jobs, windows or
native work fails with the same diagnostic as ordinary module mode.

`Application.peer(receiver)` retains an object and issues a positive ID.
Bind native events to this ID when queued. Deliver them with
`qjs_app_dispatch` on the UI thread, passing a borrowed function and
arguments. Callbacks receive the receiver as `this`. A poll adapter must
release its own references and propagate a dispatch failure. Peer and
operation IDs never repeat within the run. `dispose` removes the receiver
and cancels queued work, including work whose result is awaiting delivery.
Running handlers and JS continuations retain their own references and must
check liveness before touching native state. The first `exit` request stops
further native delivery after the current call. The runtime joins outstanding
workers before returning. Destroy the context and runtime immediately.

The 256 slots bound per-turn scanning and retained callbacks. At most eight
file or network workers can run at once to bound native stacks. Text reads
are for regular files up to 4 MiB (32 MiB total worker file buffers before
conversion). An oversized or growing file reports an error. Timers accept
integer delays from zero through 2147483647 ms. Idle waits follow the next
deadline, capped at 4 ms while polling UI or I/O. Exhaustion throws before
a work ID is returned. A cancelled worker releases its slot once it returns.
Cancellation suppresses delivery immediately and is cooperative between
file reads. A blocking filesystem call can delay shutdown.

The optional request adapter runs concurrently in a worker. Its opaque
state must be thread-safe. It owns transport limits, must honor cancellation
and returns an errno or a malloc-allocated response for the UI thread to
copy and free. The shell delivers `ENOTSUP` asynchronously because Gultall
has no socket service. The [native fixture](../../tools/fixtures/interpreters/quickjs/qjs-app-native.c)
exercises the adapter with a delayed in-process response and checks stale
window events. It does not contact a network or require a compositor.
