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
belong to [rad](https://github.com/gultall/gultall/issues/136).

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
