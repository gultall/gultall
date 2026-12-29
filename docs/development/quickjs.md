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
uses the release line table in [App Studio packages](studio-packages.md).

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

## Desktop forms

Use `qjs --app` with `gultall/ui` and `gultall/graphics`. The installed
TypeScript sources, declarations and JS live under `/usr/share/gultall`.
Each form owns its controls from open to disposal. Construct fresh forms
and controls for each document. `show()` and `new Application().run(form)`
open independent windows. The last independent close exits with status 0.

```js
import {Application, Form, Button, MessageBox} from "gultall/ui";

class Document extends Form {
    constructor(title) {
        const close = new Button(1, 8, 8, 100, 28, "Close");
        super(title, 320, 160, [close]);
        close.onClick = this.requestClose;
    }
    async requestClose(event) {
        const result = await MessageBox.showAsync(event.form, "Close this document?",
            {buttons:"yesNo", icon:"question", defaultChoice:"no"});
        if (this.visible && result === "yes") this.close();
    }
}
new Application().run(new Document("First"));
new Document("Second").show();
```

A method receives its form as `this` and `event.form`, and its control as
`event.source`. During a handler, repeated delivery of that event type to
that control is dropped until the method returns or its promise settles.
Other events and controls remain eligible. Rejection releases the guard.
Unhandled rejections still fail the application. After suspension or nested
dispatch, check `form.visible` before accessing native controls. Schedule
work against `form.peer` to cancel it on disposal.

`showModal(owner)` pumps until dismissal. `showModalAsync(owner)` returns a
promise for the same string result. Call `close(result)` to supply a result.
Open nested dialogs against the current child. The compositor blocks owner
input, keeps unrelated windows usable and restores eligible focus. Escape,
title-bar close and owner teardown return `"cancel"`. `MessageBox.show` and
`showAsync` use native buttons and icons. Supply up to eight lines and a
default choice from the requested button set. Escape cannot select a
destructive default.

Set `event.cancel = true` in a synchronous `onClosing` method to veto close.
The host checks the entire affected tree before disposing children first.
`Application.exit(status)` checks every window and returns false on a veto.
`Application.updateDisplay()` repaints dirty windows without delivering
queued script input, timers or promise jobs. `Application.processEvents()`
runs one bounded application turn. Both are unavailable inside paint.

If the desktop pump retires a window after an error, the host disposes
that form and its owned dialogs before propagating the error. An exception
escaping the event loop inside `showModal` also dismisses that dialog and
its children. These forced dismissals skip `onClosing` and resolve pending
dialog results with `"cancel"`. Surviving owners can open another dialog.

A native host links `-lqjs_window -lqjs_app -lquickjs /lib/libgultall_ui.so.1`.
See [qjs_window.h](../../userspace/libraries/qjs_window.h) for initialization.
The single UI thread retains each descriptor and its strings through close.
The bridge limits forms to 4096 controls to bound duplicate-ID checks, and
dispatches up to 64 queued events per turn before yielding to timers. It
checks the window generation on each dequeue, including after nested calls.
A synchronous paint borrows the frame only until the callback returns.
Use `graphics.viewport(x,y,width,height)` to give a nested painter local
coordinates. The new origin is `(x,y)` in the parent. The view intersects
the parent's clip and expires with the same callback. The
[App Studio designer](studio-designer.md) uses this to paint inert controls.

## Standard controls and containers

Import controls and the standalone `palette` metadata from `gultall/ui`.
Each control takes a positive numeric ID unique within the form and its
parent-relative x, y, width and height. Assign properties before showing it.
The existing Canvas flags and Button caption argument continue to work.
Flags 1 and 2 stretch width and height independently of flags 4 and 8,
which move x and y with the parent and stop at zero.

```js
import {Form, Panel, Memo, Button} from "gultall/ui";
const pane = new Panel(1, 0, 0, 320, 176);
pane.align = "client";
pane.padding = 8;
const notes = new Memo(2, 0, 0, 304, 124);
notes.align = "client";
const clear = new Button(3, 0, 0, 80, 32, "Clear");
clear.align = "bottom";
clear.tabIndex = 1;
clear.onClick = () => { notes.text = ""; notes.focus(); };
pane.children = [notes, clear];
new Form("Notes", 320, 200, [pane]).show();
```

Form height includes the 24-pixel native menu by default. Set
`nativeMenu` to false before showing a window to reclaim that space
(native v2 flag `PUI_NO_MENU`). Use `onLayout(width, height)` to update
geometry with `Canvas.setBounds` before arranging the client area. Avoid
invalidating or changing windows in this callback. `layout` returns placements with absolute bounds and ancestor
clips. Each paint recomputes them from the constructor geometry. Set
`anchors` to an array of edges. Opposing edges stretch, a single right or
bottom edge follows the parent, and left and top are the defaults. Set
`align` to top, bottom, left or right to dock in child order, or client to
take the remainder. The default is none. Padding and margin are uniform
pixel amounts. Set minWidth, minHeight, maxWidth and maxHeight to constrain
sizes, with zero for unlimited maxima. Set autoSize for preferred sizes
and fontSize for the UI font in pixels from 8 to 64. Call `invalidate()`
after changing layout or display properties while open.

FlowPanel wraps children to another row. Its preferred size fits a single
row unless maxWidth requires wrapping. GridPanel uses equal cells in
row order and defaults to two columns. Its preferred size allows the
widest and tallest child, including margins, in each cell. GroupBox adds a caption. TabControl
takes string `items` with a zero-based `selectedIndex`. Assign each child's
`page` to its tab number. Splitter takes two panes and a pixel `position`.
Set `horizontal` for stacked panes. Drag the divider or focus it and use arrows.

Tab and Shift+Tab visit eligible controls in increasing `tabIndex` order
within each container. Visibility, tab page, clipping and enabled state
are checked before each input event. Captured button releases must be
inside the ancestor clip to activate the button. Set `tabStop` false to skip one. `activeControl`
identifies the focused control. Set `accessibleName` for non-captioned fields.
RadioButton groups are local to siblings with equal `group`. Hidden members still belong to their group. Use arrows to
select within a group, Space for CheckBox, and Enter or Space for Button.
ListBox and ComboBox take string `items` and expose `selectedIndex`.
Use arrows, Home, End and Page Up or Down. Space opens the combo list.
TextBox and Memo support pointer selection, Shift navigation, Ctrl+A and
replacement. `select(start,end)` and `selectedText` use Unicode scalar
offsets. Memo accepts Enter for a newline. The wheel scrolls longer memos
and lists. Changes from editing or choosing values invoke `onChange`.

## Files and personal settings

In an application module, import `File` and `Preferences` from
`gultall/services`. A source run selects its project before opening forms.
A packaged application uses the immutable manifest UUID supplied by the
runner and omits the `useDevelopment` call.

```ts
import { File, Preferences } from "gultall/services";

Preferences.useDevelopment("8e7b4778-807d-4086-9a8c-d122ae364356");
const settings = Preferences.load({editor: {wrap: true}, recent: ["notes"]});
try {
    const text = await File.readTextAsync(settings.recent[0]);
    File.writeText("copy", text);
    await Preferences.saveAsync(settings);
} catch (error) {
    // Keep the document open and report the failed operation to the user.
    throw error;
}
```

`File.readText` and `File.writeText` operate on ordinary paths with the
process's access, working directory and a 4 MiB UTF-8 text limit. A write
creates or truncates the file and can leave partial contents on failure.
The synchronous calls can block UI dispatch. The corresponding
`readTextAsync`, `writeTextAsync`, `loadAsync` and `saveAsync` promises use
the same eight-worker limit as application reads. Errors throw or reject.
Await dependent writes before reading or exiting. Serialization and JS
callbacks run on the interpreter thread. Embedders install
`qjs_window_preferences` in `QJSAppHooks.preferences` for settings access.

Settings use the filename `studio-<uuid>.jsonc` in the ordinary system,
machine and `$HOME/etc` layers. Each operation captures HOME at submission.
`Preferences.save(value)` atomically replaces the personal `preferences`
member with a JSON object. `load(defaults)` overlays saved values recursively
on a fresh copy of the defaults. Arrays and scalars replace inherited values.
Malformed or unreadable layers report errors. A UUID scopes data and grants
no access. Copying, renaming or rebuilding with the same UUID keeps settings.
Use a fresh UUID when instantiating a template.

Source runs use `studio-dev-<uuid>.jsonc`. Pass `true` as the second argument
to `useDevelopment` to share normal preferences. Even while sharing,
`Preferences.resetDevelopment()` removes only the two personal development
overrides for the selected project. Production runs reject reset.

Set `form.geometryKey = "main"` before showing an independent form to opt
in. Give each window a distinct key of ASCII letters, digits, underscores
or hyphens. Closing after veto checks saves its normal frame origin and
client dimensions under `geometry`. The compositor fits restored bounds
to the current work area before first paint. Modal dialogs remain centered
on their owner. Saving preferences preserves separately stored window keys.
