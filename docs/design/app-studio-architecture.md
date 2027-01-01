# App Studio architecture

Target design for [#13](https://github.com/gultall/gultall/issues/13).
Use the [product specification](app-studio.md) for priorities and observable
behavior. This is a design record for future implementation. Existing system
contracts are linked where they constrain it. Concrete schemas, API spellings,
protocols and algorithms below are proposals for founder review before freezing
interfaces. Resolve consequential changes with the founder and record them here.

## Bootstrap and ownership

Build the native graphics, window and QuickJS host interfaces first. Implement
the common project tools in TypeScript, bootstrap their initial JS with a
pinned compiler and use the resulting `rad` to build progressively more of
the environment. Keep a documented clean build from source without requiring
a previously installed IDE. Compare bootstrapped and self-built behavior.
Ship the IDE as `app-studio`. Make the designer, inspector, editor and standard
component sources accessible to developers. Verify the IDE can open, modify,
build and run a second copy of itself without overwriting the working copy.

| Owner | Responsibility |
| --- | --- |
| Native toolkit and bindings | Window lifetime, input, drawing, OS capabilities and QuickJS host callbacks |
| Public TypeScript toolkit | Controls, layout, forms, actions and services shared by IDE and user apps |
| Shared development tools | Project graph, templates, checking, compilation, resources and packaging |
| Language service process | Incremental diagnostics, completions and navigation over versioned editor buffers |
| Design host process | Trusted component construction, layout and rendering for the selected form |
| Application runner process | User program, form instances, event loop and optional debugger endpoint |

Keep compiler, component failures and user exceptions outside the IDE process.
Use scoped IPC handles and bounded, versioned requests with project/session
identity, request ID, document revision and explicit error replies. Ignore stale
responses. On peer loss release outstanding handles, preserve source edits and
offer restart. A worker must never obtain desktop-shell authority from the IDE.

## Project model

Proposed version 1 uses UTF-8 JSON and ordinary relative paths. One project
directory contains `.folder.jsonc`, `NAME.studio` (formerly `project.json`), developer-owned `main.ts`,
`forms/Document.form.json`, `forms/Document.ts`, optional `controls/*.control.json`
and matching modules, `modules/`, `assets/` and disposable `build/` outputs.
Console projects need only manifest and entry source. Keep generated declarations
and intermediates separate. Example manifest:

```json
{
  "format": 1,
  "id": "a19c26c1-3f22-4a6e-98ac-130cbe1d5484",
  "name": "Notes",
  "version": "1.0.0",
  "type": "graphical",
  "entry": "main.ts",
  "runtimeApi": 1,
  "dependencies": {}
}
```

Generate a fresh UUID on creation from a template. Preserve it on ordinary
copy, rename and rebuild. It scopes preferences and confers no authority.
Use `graphical` and `console` first. Reserve project references for P1 code
and component libraries. Reject unsupported versions, conflicting IDs, missing
references, cycles and paths escaping the project. Report errors at the source.
Use a shared resolver with canonical project-relative module and resource names.
Keep the entry point explicit. Generate the starter once, for example:

```ts
import { Application } from "gultall/ui";
import Document from "./forms/Document";
new Application().run(new Document());
```

### Form identity

Example shortened IDs illustrate the structure. Allocate persistent IDs
for forms, components, actions and bindings. Identify events by their public
key and handlers by module and exported class member.

A form may include a top-level `title` for the initial window caption.
Omitting it uses the project name. This leaves the form's `name` available
for its class identity.

```json
{
  "format": 1, "id": "f1", "module": "Document.ts",
  "name": "Document", "size": [480, 320],
  "children": [
    {"id": "b1", "type": "Button", "name": "clearButton",
     "bounds": [12, 12, 80, 24], "anchors": ["left", "top"],
     "tabIndex": 0, "properties": {"text": "Clear"}}
  ],
  "bindings": [
    {"id": "e1", "source": "b1", "event": "click", "handler": "clearButton_click"}
  ]
}
```

A saved control ID never depends on index, display name or caption. Use ordered
children for containment and stacking, separate tab order, explicit nonvisual
components and ID references for actions. Move preserves IDs. Paste allocates
new IDs and remaps internal references. Report unresolved external references.
On rename update generated declarations and offer a symbol-aware handler
rename. Declining leaves the existing member binding intact. Validate collisions
and signature changes. Never delete a shared handler implicitly. Apply paired
edits and undo as one transaction or leave both documents unchanged.

## Compiler and commands

Use the [Gultall QuickJS port](../development/quickjs.md) and standard
TypeScript ES modules. Keep JavaScript usable as source and as the runtime
format. Pin and license the JS compiler distribution and library declarations
in the normal developer toolchain. Supply filesystem and language-service hosts,
including unsaved buffers for editing. Do not assume Node or browser globals.
Generate form types from the project graph. Type-check event signatures,
resource names and referenced members without evaluating project modules.
Default to strict TypeScript. Reject build errors before replacing any executable.

Use a long-lived service to amortize startup. Distinguish editor revisions from
saved build inputs. Invalidate dependent declarations on design changes and
discard diagnostics for superseded revisions. Map diagnostics and debugger
locations back to project-relative TypeScript paths, lines and columns. Test
Unicode offsets, multiline statements and changed source between runs.

| Command | Contract |
| --- | --- |
| `rad new Notes` | Create a blank application. Also support `--console` and `--template notepad`. Refuse destructive replacement. |
| `rad check [project]` | Validate manifest, types, forms, actions, handlers and assets without running user code. |
| `rad build [project]` | Check, compile and package. Support `--release` and `--output PATH`. |
| `rad run [project] -- args` | Build and spawn, forwarding arguments, streams and status. Fail closed on build failure. |
| `rad clean [project]` | Remove only known generated outputs. Preserve sources, unrelated files and recovery records. |

Default to the current project directory. Send diagnostics to stderr with
nonzero status on failure. IDE and CLI consume the same build API. Graphical
project management owns add/remove file operations. Use [folder actions](../using/folder-actions.md)
for the editable directory. Pass the folder as one argument to installed
commands. Default to Open in App Studio when folder policy permits.

### Evidence and limits

The initial experiments used TypeScript 6.0.3 and QuickJS 2026-06-04.
The compiler loaded on Gultall under QEMU TCG, diagnosed a deliberate TS2322,
provided completion, rechecked the correction, emitted a source map and ran
the emitted module independently. A small simulated form took roughly nine
guest seconds including startup. The host process peaked around 71 MiB.
Measure realistic projects on hardware before choosing service budgets.
JavaScript is the fallback if real compiler workloads prove impractical.

Reproduce the compiler test with a form declaration whose body.text is a
string. Assign 42, request completion after body., replace the number with
an empty string and run the emitted module in a fresh process. Confirm that
clearing one of two instances leaves the other unchanged. Keep these checks
in the guest suite alongside the debugger cases below.

## Public toolkit

Extend the [hosted form contract](../../userspace/libraries/ui.h) additively.
The v1 blocking entry point permits one active form per process and passes
control indices. Preserve existing callers. Introduce independently managed
window instances and an event pump shared by native and script clients.
Map each instance and stable control ID to a live peer with a generation.
Invalidate peers on disposal and reject stale callbacks. Keep current window
connections until measurements from [#50](https://github.com/gultall/gultall/issues/50)
justify a transport change. Preserve the native terminal and dialog regressions.

Expose `gultall/ui` and `gultall/graphics` to standard and third-party controls
through identical public operations. Native primitives provide geometry,
surface invalidation, clipping, drawing, text measurement and editing, focus,
pointer capture and keyboard routing. TypeScript controls own composition
and behavior. Canvas paint receives a scoped graphics object invalid after
paint returns. Custom dropdown drawing gets a clipped row and selection state.
The standard list retains focus, scrolling, navigation and selection.

### Layout and actions

Use one layout engine and one set of measurements in designer and runner.
Proposed order per container: inset padding, measure auto sizes, allocate
docked children in explicit order with client consuming remaining space,
then apply anchors from saved parent/child bounds to free children. Opposing
edges stretch, a trailing edge moves, a leading edge stays fixed. Clamp to
minimum and maximum sizes. Avoid cumulative drift by recomputing from the
original baseline. Flow and grid containers own child placement. Test extremes,
nested panels, changed fonts and round trips to the original size.

Actions expose command text, shortcut, icon, hint, enabled, visible and checked
state and one execute event. Fan out changes to subscribers. Dispatch once per
gesture in the active eligible window and release subscriptions on disposal.
Bind standard clipboard and undo actions to focused controls. Extend the
[menu artwork](../../userspace/libraries/ui/menu_icon.rs) through public icon
names shared by the inspector, menus, toolbar and native toolkit. Preserve
existing IDs. Package project assets and expose typed resource references.

### Component interfaces

A UserControl pairs a visual description with a TypeScript class. Public
accessors, fields, methods and typed events define the interface. Use the
compiler's symbol model plus statically readable metadata for defaults,
categories and editors. Do not depend on erased types at runtime. Provide
a design-mode indicator for sample rendering. P1 custom controls may own
painting and input using these public primitives. Library consumers should
need neither privileged host access nor compiler plugins.

## Windows and execution

Each application owns one UI thread and QuickJS runtime. Each constructed
form owns its controls and state. Invoke the bound method with the form as
`this`. The event references that instance as `event.form` and identifies its
source. Independent forms can share a class. Code modules may explicitly
share state. App Studio hosts one project per process and main window.
Keep tools inside that window and use owned dialogs for modal decisions.
Each form design and its source share one document identity and undo history.
Navigation activates an existing tab when possible. The designer clips and
scrolls inert stock controls within a simulated frame. Only explicit Run starts
the built application in its own process with independent native windows.

Dispatch one handler at a time except during explicit nested pumping or
async suspension. Integrate QuickJS jobs with timers, native I/O completions
and window events. Use bounded batches so input and painting make progress.
On teardown cancel pending work and prevent callbacks into dead instances.
Leave per-handler async reentry policy open for review. P1 workers use
separate runtimes and messages. They have no direct control access.

- `show()` opens a modeless window. `showModal(owner)` runs a nested eligible
  event loop and returns a result. `showModalAsync(owner)` resolves a promise.
  Both use the same owner stack. Block input to the affected owner chain,
  repaint it and continue dispatching unrelated windows. Store results before
  disposal, restore eligible focus and settle each dismissal once.
- Map `MessageBox.show` and `showAsync` to native button sets, stock icons,
  default choice and safe dismissal. Escape and title-bar close cannot confirm
  deletion. Closing an owner unwinds descendants. Test nested dialogs and
  owner closure during a callback.
- `Application.updateDisplay()` runs layout and paint only. The broader
  `processEvents()` dispatches pending eligible input, timers and callbacks.
  Revalidate live objects after each reentrant call. Exit after the last
  independent application window or `Application.exit(status)`. Process
  cancellable closing events before committing shutdown.
- Provide synchronous file and dialog APIs plus explicit Async variants.
  Ordinary synchronous I/O can stall the UI. Use async networking. Preserve
  shell arguments, redirection, cancellation and status for console programs.

## Storage and recovery

Use [layered JSONC settings](../../userspace/libraries/settings.rs) beneath
`Preferences.load(defaults)` and `Preferences.save(value)`. Serialize JSON
values under the user's application ID. Inject a development namespace on IDE
launch and allow explicit sharing. Reset only that development namespace.
Keep trust records separate from both. Validate restored window geometry
against the current work area when persistence is enabled.

Treat coordinated source and design edits as a versioned document set.
Stage writes beside destinations and publish via replacement. Multiple
renames alone cannot commit an entire project atomically. Track a pending
save generation and retain recovery data through partial failure. Refuse to
build an incomplete generation. Record periodic user-private snapshots with
base revisions, dirty buffers, form state and project membership. Publish a
complete recovery index last. On restart offer recovery without overwriting
newer disk content. Retire only generations superseded by a successful save
or explicit discard. Test interrupted writes, full disks and external edits.

## Trust and design host

Only IDE-created or explicitly trusted projects may run design code. Keep trust
outside the checkout. Bind it to a local project location and identity rather
than trusting an ID copied from a manifest. Reconsider trust after replacement
or a change of executable component inputs from outside the session. Never
trust a project solely because its folder supplied a launcher command.
Restricted opening uses data-only parsing and stock components. Do not
execute project initializers, getters, custom renderers or build hooks.
Preserve unknown values through a restricted save.

Start the design host separately. Pass validated descriptions and only the
resources and IPC rights needed. Process separation provides crash containment.
It does not by itself restrict file access. Document effective permissions and
honor normal caller and quarantine rules. Route design gestures to the IDE,
keep ordinary app events disconnected and return renderings and hit-test
geometry by revision. On timeout or crash keep the document editable, show
a placeholder and permit retry. F5 starts a distinct application process.

## Debugger

Proposed debug builds insert statement probes using the TypeScript syntax
tree. Associate each probe with module, original span, activation and a
scope evaluator. Keep generated names collision-free. Release builds omit
probes. A session-private channel carries breakpoint changes, pause, stop,
step commands, output and expression requests. Allow expression execution
only for the active paused session and frame. Evaluate with application
authority. Surface expression failures without losing the original stop.

Step Into selects the next eligible statement, Over waits for the current
activation or its caller, Out waits for the caller. Explicit breakpoints can
interrupt stepping. Track activation identity across recursion and suspension.
Freeze the build's source and mappings while editors evolve. Show unmapped
breakpoints explicitly. Bound debugger output and keep Stop available even
when the target cannot cooperate. Disconnect must not strand a paused child.

The spike proved synchronous stepping and live mutations for selected methods.
Its catch counter and last closure cannot guarantee pre-unwind inspection
through finally blocks, native callbacks or async jobs. Test caught, uncaught,
rethrow, cleanup, rejected promise and noncooperative loop cases. Evaluate
engine hooks if instrumentation cannot preserve semantics. P0 needs the
failing scope at a meaningful stop. A normal unhandled failure reports the
original file, line and error and leaves the IDE available to fix and rerun.
Define and review the async failure boundary before claiming full support.

## Package and compatibility

The [v1 runtime contract](../development/studio-packages.md) specifies
the index fields, limits, source line table and API 1 compatibility.
Version 1 uses an eight-byte ASCII magic `GULTAPP!`, little-endian u32
format version and u32 UTF-8 JSON index length, followed by the index and
payload. Include manifest, entry, minimum system API, GUI/console type and
a table of canonical names, kinds, payload-relative byte offsets and lengths.
Store portable JS modules, form descriptions, assets, icon and diagnostic
mappings. Keep original path and line information in release builds even if
full maps and original sources are omitted. Debug builds retain the source
snapshot. Defer compression choices until measured. No required suffix.

Validate version, index size, integer ranges, duplicate paths, overlap,
truncation and all references before executing initializers. Publish only a
complete validated executable. The magic identifies a format, never trust.
Register a system-owned native ELF launcher (`/bin/rad-runner`) through
[registered formats](../architecture/syscalls.md#calls-7576-and-registered-executable-formats-m48a).
Use call 76 to read the matched snapshot. Never reopen the display path for
execution. Preserve caller permissions, arguments, working directory, streams
and job behavior. File Manager must recognize and launch the same file.

Version the package schema separately from the required runtime API.
Retain old supported behavior across system updates. Reject unsupported
formats or missing APIs with actionable required and available versions.
Only the OS supplies QuickJS, runner and standard controls. Bundle app code
and resolved third-party modules. Test a previous compatible artifact after
an upgrade, a newer unsupported one, and a renamed executable on a clean
runtime-only installation.
