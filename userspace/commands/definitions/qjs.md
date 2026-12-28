Run `qjs script.js arg` or `qjs -e 'print(6 * 7)'`. For files, the
`scriptArgs` array starts with the script path followed by its arguments.
With `-e` or `--eval`, it contains the arguments after the code. Use
`--` before a filename beginning with a dash. An executable script can
start with `#!/bin/qjs`.

Use `qjs -` to read a whole program from standard input. With no file,
`qjs` runs redirected or piped input, or prompts in Terminal. The prompt
evaluates one line at a time. Press Ctrl+D to finish input.

Use `-m` or `--module` before the file or expression to force module
mode, including for top-level await. Files ending in `.mjs` (in any
letter case) and programs with detected import or export declarations
use module mode automatically.
Relative imports resolve from the script's directory.

Use `print` or `console.log` for output. Import the QuickJS standard
module for file, stream and environment access with your usual permissions.

```js
import * as std from "std";
const out = std.open("answer.txt", "w");
if (!out) throw Error("cannot open answer.txt");
out.puts("42\n");
if (out.close() < 0) throw Error("write failed");
print(std.loadFile("answer.txt"));
```

The default shell mode drains pending promise jobs. It omits the upstream
`os` module, workers, timers, native module loading and the `std.urlGet`,
`std.popen` and `std.fdopen` functions. Standard streams remain open.
A module waiting with no runnable job reports an error.

Use `--version` to print the release and `-h` or `--help` for usage.
Script errors exit with status 1. Invalid options exit with status 2.

For native embedding, include `<quickjs.h>` and link with `-lquickjs`.
The library provides the engine. The host supplies I/O and module loading.
The SDK starts with a 32 KiB recursion budget on the default 64 KiB host
stack. To match the shell, link with `-Wl,-z,stack-size=2097152` and
call `JS_SetMaxStackSize(rt, 1024 * 1024)` before creating the context.
See `/usr/share/licenses/developer/quickjs` for the upstream license.

## Application modules

Use `qjs --app main.js arg` to run a file as an ES module with asynchronous
dispatch. The path remains `scriptArgs[0]`. The application inherits the
caller's files, pipes and working directory. It finishes when module evaluation,
promise jobs and native work complete, or after `Application.exit(status)`
requests a status from 0 to 255.

```js
const id = Application.peer({ name: "notes" });
Application.readText(id, "notes.txt", function (error, text) {
    if (error) Application.exit(1);
    else print(this.name, text);
    Application.dispose(id);
});
```

Use `Application.timer(id, milliseconds, callback)` for a one-shot timer.
Both operations return a work ID for `Application.cancel(workId)`. Disposal
cancels all future deliveries to that peer. Async functions already running
must recheck their own state after suspension. `Application.request(id, url,
callback)` requires a native transport. The shell currently reports an
unsupported operation through the callback. Read and request callbacks
receive a numeric error (zero for success) and UTF-8 text on success.
See the QuickJS development guide for limits and native adapters.

In a graphical desktop, `qjs --app` also supports imports from `gultall/ui`
and `gultall/graphics`. Open a form with `show()`, or use `showModal(owner)`
or `await showModalAsync(owner)` for a dialog. The last independent window
ends the application. Set `event.cancel` in a synchronous `onClosing` handler
to veto closing or explicit exit. Use `Application.updateDisplay()` for
paint alone and `Application.processEvents()` for a reentrant event turn.

Import `Panel`, `Memo`, `TextBox`, `Button` and other standard controls from
`gultall/ui`. Give each a unique positive ID and parent-relative x, y, width
and height. Set `panel.children` before showing the form. Use `align` for
docking, `anchors` for resizing and `tabIndex` for keyboard order.

With `--app`, import `File` and `Preferences` from `gultall/services`.
Use `readText` and `writeText` for UTF-8 files up to 4 MiB. Use
`Preferences.useDevelopment(projectId)` with a stable project UUID before
`load(defaults)` and `save(value)`. Each operation has an `Async` variant.
Pass a second argument of `true` to share normal preferences. Reset with
`Preferences.resetDevelopment()` affects only the development copy.

## Debug sessions

Use `qjs --debug main.js` with an instrumented TypeScript build. The
launcher must give the process a private command pipe on descriptor 3 and
an event pipe on descriptor 4. It must drain events, send Continue at
entry and keep the command pipe open for the run. Closing the command pipe
or sending a line containing `stop` ends the process with status 130.
Immediate accepts trusted JavaScript with the application's full authority.
See the TypeScript development guide for the protocol.
