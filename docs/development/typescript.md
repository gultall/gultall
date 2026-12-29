# TypeScript on Gultall

The developer image includes the [pinned](../../config/toolchains/developer/sources.json)
TypeScript 6.0.3 compiler and matching library declarations from Microsoft's
npm distribution. The image build verifies the archive before extraction.
See `/usr/share/licenses/developer/typescript` for Apache 2.0 terms and
third-party notices. [QuickJS](quickjs.md) runs both the compiler and the
emitted ES modules. No installed IDE, Node, npm or browser is needed.

## Bootstrap

Build a normal image with `just build-system`. In a new writable scratch
directory on Gultall run

```sh
echo 'export const answer: number = 42;' > answer.ts
echo 'import {answer} from "./answer.js"; if (answer !== 42) throw Error();' > main.ts
qjs /usr/share/typescript/bootstrap.mjs answer.ts main.ts
qjs -m main.js
```

Supply all project-relative TypeScript inputs including declarations.
The compiler uses strict checking, ES2022 libraries and syntax and ES module
resolution with explicit relative extensions. The only package metadata is
a synthetic module marker internal to the host. Project imports resolve
against the supplied list. Each source emits a sibling `.js` and `.js.map`
with original source content. A failed check prints diagnostics and exits
before writing. Use a separate private scratch tree per bootstrap because
the script writes directly, refuses readable existing outputs and can leave
partial files on I/O failure. Packaging and atomic executable replacement
belong to [rad](studio-projects.md#create-and-run).

## Editor and build consumers

[compiler.mjs](../../userspace/typescript/compiler.mjs) exports
`openProject(paths)`. Open from the project directory with an explicit
validated graph. Callers own containment checks including symbolic links.
The service loads disk files once at revision zero. It never evaluates
project code. Send requests to `project.request(object)` and call
`project.dispose()` when finished. Open a separate project for builds from
saved files. Open again when the file list or saved inputs change.

For a persistent editor process, run
`qjs /usr/share/typescript/worker.mjs answer.ts main.ts` with ordinary
pipes. Send one JSON object per line and read one reply per line. For example

```json
{"id":1,"op":"check","revision":0}
{"id":2,"op":"edit","revision":0,"path":"answer.ts","text":"export const answer: number = 42;"}
{"id":3,"op":"complete","revision":1,"path":"main.ts","offset":9}
{"id":4,"op":"emit","revision":1}
```

* An edit replaces a buffer, including a generated declaration, and
  increments the shared project revision. No other request changes it.
* Completions return an `entries` array of names. Checks and emits return
  `diagnostics` and `outputs` arrays. Only successful emits include output
  objects with `path` and `text`. Neither operation writes files.
* Each reply carries the request ID and resulting revision or an error.
  The worker rejects stale requests. The editor must ignore replies from
  an earlier process, obsolete request IDs or superseded revisions. Close
  input to stop. Replay outstanding edits on a new process after restart.
* All offsets and columns count UTF-16 code units. API lines and columns
  start at zero. The bootstrap displays one-based coordinates.
  [originalPosition(map, line, column)](../../userspace/typescript/source-map.mjs)
  takes a parsed compiler map and generated coordinates. Its source path
  is relative to the map directory. An unmapped location returns undefined.
  Keep maps with the matching build to avoid displaying a newer source.

## Qualification and measurements

Run `just test interpreters --only typescript --accel tcg --output build/ts-run`
on a freshly built image. The [probe](../../tools/fixtures/interpreters/typescript)
checks TS2322, Unicode locations, completions, an unsaved correction, source
mapping, declaration invalidation, stale requests and restart. A second
interpreter runs the emitted modules and checks two independent instances.

For [physical measurements](https://github.com/gultall/gultall/issues/161),
copy the fixture files to an empty writable directory on the target.
Close other qjs processes and run `shell run-typescript.sh` there. Use a
fresh directory for each repetition. Record the build, CPU, RAM, power
profile and storage. The probe uses the qjs row from `/sys/processes`.
Cold time includes compiler loading, disk snapshots and first diagnostics
across 67 inputs with 2,048 extra exports. Incremental time covers one edit
and recheck following completion. Resident bytes are sampled after recheck,
not a peak. Both timings include sampling overhead. Emulation cannot set
hardware budgets. Retain TypeScript pending these results. JavaScript
remains a fallback if real projects prove impractical.

The initial standard image run on a four-vCPU Q35 guest with 4 GiB RAM
under QEMU TCG took 19,793 ms cold and 6,480 ms for the edit and recheck.
The compiler had 464,912,384 resident bytes after rechecking. These values
include processing the ES2022 declaration set. They warrant measuring
memory pressure alongside latency before setting IDE service budgets.

## Canvas and controls

In a new writable guest directory, try the [Canvas example](../../userspace/examples/canvas.ts).

```sh
cp /usr/share/examples/canvas.ts .
qjs /usr/share/typescript/bootstrap.mjs canvas.ts
qjs --app canvas.js
```

The system build runs the same bootstrap under a host build of the pinned
QuickJS shell. With `--declaration` before the input names the bootstrap also
emits sibling `.d.ts` files. The installed compiler resolves `gultall/graphics`
and `gultall/ui` from these SDK declarations. Look in `/usr/share/gultall` for
the implementation, including the [standard Button](../../userspace/studio/ui/ui.ts)
built on [Canvas](../../userspace/studio/ui/graphics.ts).

The stock `Button` shares the native dialog painter for its gradient,
focus outline, caption and pressed and disabled states. Moving the pointer
over a button preserves the native idle appearance. Set `button.primary = true`
to use the primary action colors. Route any form-wide Enter shortcut
through the form's key handler and consume the event after handling it.
Focused buttons already respond to Enter and Space.

Override `onPaint` for a custom tile. To reuse native artwork inside a
custom painter call `graphics.button(x, y, width, height, label, state)`.
The optional state object accepts `primary`, `pressed`, `focused`, `disabled`
and `fontSize` (8–64 pixels, default 15). The native equivalent is
`PUI_DRAW_BUTTON`. Clipping a button preserves the original caption origin
and gradient. The paint event's `enabled` flag accounts for disabled parents.

Give each control a positive unique ID, position and extent in pixels below
the 24-pixel menu bar. Resize flags combine stretch X (1), stretch Y (2),
move right (4) and move down (8). Tab and Shift+Tab follow the form's control
array. Use `focus()` to move focus directly and `invalidate()` to request a
fresh frame after state changes. Key and pointer events carry native scan
or button codes. Pointer coordinates are relative to the control and can go
negative. Press starts capture through release or cancellation. Call
`capturePointer(false)` to release early or `capturePointer()` to request
routing within the window.

Draw synchronously in `onPaint` using the event's current size and focus
state. Colors are RGB integers. Images take a tightly packed RGBA8 ArrayBuffer.
Text uses a 15-pixel font with a baseline Y coordinate. `clip` returns an
intersected view in the same coordinates. All drawing stays inside the
control. Retaining a view past the callback or across an await makes drawing
throw ReferenceError. Detached controls likewise reject window operations.
The [native ABI](../../userspace/libraries/ui.h) returns -116 for a retired
paint token. Older v2 descriptors remain valid for their original controls.

## Debug sessions

Request `{"op":"debug","revision":0}` on a project, or supply `--debug`
before the inputs to bootstrap.mjs. The project reply adds `probes` with
original `path`, `line`, `column`, `offset` and `length`. Keep the reply
and maps with their revision and launch from a private copy of its outputs.
Use the maps' `sourcesContent` to show that revision after edits. Ordinary
emit and bootstrap omit the probes, evaluator and debugger import.

Launch `qjs --debug main.js` as a child with two fresh anonymous pipes.
Give the child only the command read end on FD 3 and event write end on
FD 4. Close the parent's copies of those ends after spawn. Keep standard
streams separate. See the [guest client](../../tools/fixtures/interpreters/debugger/client.c).
Use one UTF-8 JSON object per line. Always drain events and reap the child.

* The first event is `{"event":"stopped","reason":"entry","stop":1}`.
  Set initial breakpoints and send `{"op":"continue","stop":1}`.
* Send `{"op":"break","path":"main.ts","line":5}` or `clear` at any time.
  Check the launch's probe table for valid files and **zero-based** lines.
  Commands are acknowledged by name. A line without a probe produces
  `unmapped` when its module registers, or immediately if already loaded.
* `{"op":"pause"}` stops at a statement. A source stop identifies the
  frame, probe location, reason and a new stop number. Send `continue`,
  `into`, `over`, `out` or `eval` with that number. Into takes the next
  probe, Over waits for this activation or its caller and Out waits for
  its caller. Explicit breakpoints take priority.
* `{"op":"eval","stop":2,"expression":"count = 5"}` executes JavaScript
  in the paused scope with application authority. Only send trusted code.
  A `result` carries a string value. An `error` preserves the stop.
  Expressions may mutate state or block, and do not recursively break.
* `print` and `console.log` produce `output` events with `text`. The runner
  limits messages and displayed values to 2,048 UTF-16 units and console
  text to 65,536 per run, then signals `truncated`.
* Send the literal line `stop` or close the command pipe to terminate even
  between probes or during a blocked evaluation. A separate native reader
  exits the process with status 130. Keep commands within 4,096 bytes and
  at most 16 outstanding. Overflow aborts the session with status 2 so
  a full queue cannot block Stop.

### Exception boundary and limitations

The [transform](../../userspace/typescript/instrument.mjs) records lexical
catch coverage at each statement and uses guards inside cleanup boundaries.
An escaping synchronous exception stops with the throwing statement's
scope before user cleanup. Continue propagates the original value. A
later `finally` can still suppress or replace it. A replacement throw gets
a fresh stop even for the same value. A synchronous generator uses the
catch coverage of the caller resuming it.

The runner retains each tracked rejection’s scope until handled or reported.
Unhandled async failures stop at the job checkpoint. Captured variables
are live bindings and can reflect cleanup by then. In debug builds a
wrapper around `Promise.prototype.then` carries the original scope through
chains without a rejection handler. When QuickJS has no rejection record,
for example when a chain is attached while its promise is pending, the
debugger uses the forwarding statement's scope.

Compared with the original synchronous experiment, this supports nested
functions, recursion, interleaved awaits, native application callbacks,
dynamic commands and process cancellation. It remains statement-level
instrumentation. Parameter initializers, implicit iteration, uninstrumented
libraries and code evaluated dynamically lack independent probes. A native
library that catches an instrumented callback's exception internally can
cause an early stop. Module declaration initializers retain module scope
and may reach the module rejection boundary. Pause waits for the next probe
in long expressions and empty loops. Engine diagnostics on stderr still
refer to emitted files.

Run `just test interpreters --only debugger --accel tcg --output build/debugger`
after rebuilding the system image.
