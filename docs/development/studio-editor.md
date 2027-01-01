# App Studio Code view

Use F12 to switch between Design and Code in the active form tab. Standalone
modules open directly in Code. Opening a different tab preserves the document
selection and scroll position. Editing sends changes to the same project
history and recovery buffer as design changes.

Choose an object at the top of Code to list its events. The event list shows
the bound method or marks the event unbound. Selecting a binding navigates to
the existing method. For the event already displayed, press **+** to open it.
For an unbound event **+** creates a typed method and binding. Inspecting
unbound events leaves source alone. Method insertion expects the starter's
default exported class extending the generated form class. If the class or
a bound method is unrecognizable, check the status message and use Members.

| Shortcut | Action |
| --- | --- |
| Ctrl+M | List functions, methods and handlers in the current buffer |
| Ctrl+F7 | Check the open project, including unsaved files |
| Ctrl+Space | Complete at the caret or switch between Common and All |
| Ctrl+Shift+Space | Show a call signature inside argument parentheses |
| Ctrl+G | Open Immediate while paused, otherwise find the definition under the caret |
| Ctrl+F, Ctrl+H | Find or replace literal text within this file |
| F2 | Rename the selected control |
| Esc | Dismiss suggestions or close the bottom strip |
| Tab, Enter | Insert four spaces or start a line with matching indentation |

Use the Code dropdown for the same commands. In a result list, use the
arrows and Enter or click **Go**.
For replacement, use **Next** to find the next match and **Replace** to
replace a selected match and advance.

### Completion and call tips

In a Button click handler, type `event.` and look for `form` and `source` beside
the caret. Studio starts preparing TypeScript when you open a project.
If the list takes longer than 150 ms, **Loading suggestions…** appears
near the caret. You can keep typing while it loads. Type `f` to filter the list.
Press Tab or Enter to accept the highlighted name, then type a period again
to see form members. Choose an
item by clicking it or moving with the arrows, Page Up and Page Down.
Escape dismisses the list without changing the text. The list keeps focus
in the editor. Each icon indicates a symbol kind and the footer spells out
the selection's kind and shows available type information.

**Common** prioritizes project members, contextual values and frequent
properties. Click the footer or use Ctrl+Space to switch to **All**.
Optional chaining also opens the list. A typed assignment may suggest
literal values, including booleans and enum members. Type an opening
parenthesis or comma to see the current call and active argument. Choose
**Code → Toggle auto-list** to disable or restore automatic suggestions
for this Studio session. Ctrl+Space and Ctrl+Shift+Space still work.

Control rename updates TypeScript references, preserving control IDs.
For a binding named with the control's prefix, choose **Yes** to rename the
method and update all bindings to that method, or **No** to keep its name.
Conflicting members and ambiguous locations abort the edit.

## Implementation and verification

An installed QuickJS worker loads the compiler and regenerates typed form
bases from snapshots of the workspace. It never imports project source.
The UI discards obsolete responses when the context changes. Prefix edits
filter the current candidates locally, including while the first request
is in flight. Compiler locations
are UTF-16 offsets. The editor translates them to scalar indices with
normalized line breaks. Diagnostics on virtual modules navigate to editable
form source. Source highlighting is lexical and handles unfinished comments
and strings. It treats template literals as a single string.

Requests run one at a time. A serialized snapshot can occupy at most 24 MiB
and a reply at most 1 MiB. Check lists up to 256 results. After the project
trust decision, the worker starts asynchronously with a snapshot of the
project, even in Design.
This step analyzes source as data in both trusted and restricted projects.
A newer queued request supersedes an older queued request. If the worker
connection fails, the editor retries a completion or signature request once
while the original context is still active. Moving away or pressing Esc
discards pending suggestions. The editor caches six recent lists keyed by
the document, surrounding source and remaining project files.

Run the static worker and handler tests with the bootstrap QuickJS binary
and the SDK staging directory containing both the compiler and compiled IDE.

```sh
python3 tests/applications/check_studio_editor.py "$qjs" "$stage/usr/share"
```

For a desktop check, place a TextBox named body and two buttons. Generate a
click binding on just one. Enter `event.form.body.` inside that method,
complete `text`, and assign a number after a string containing an emoji on
the same line. Check the project and navigate to the type error, then change
the value to a string. Add a helper function, jump to it with Members, and
return to the click handler twice. Inspect the second button's events.
Verify that only one handler exists. Toggle F12 and visit main.ts before
returning to check unsaved text and caret retention. Try both choices in
the rename prompt with Undo between trials.

## Compiler diagnostics

Ctrl+F7 checks the current buffers in Code view. F5 saves all files before
building. Both commands use structured source spans and show up to 256
diagnostics in Output, with the first row selected. Use arrows and Enter
or click a row to jump to the highlighted span. F8 and Shift+F8 move to the
next and previous diagnostics. Ctrl+F8 reads the selected message in a dialog.
Hover over a marked line to read the message. Errors use a red gutter marker
and squiggle. Warnings use amber. Plain log entries do not open files.
Editing invalidates the results. Run Check again after making corrections.

The line-number gutter, source text, selection, pointer hit tests and popup
anchor share the same fixed-cell geometry. The system JetBrains Mono NL face
uses one cell per scalar, even for a missing glyph. Tabs advance to the next
multiple of four cells. The public Graphics helpers `cellWidth(size)` and
`cellText(x, baseline, text, color, size)` use the same integer advance.
Native clients use `PUI_CELL_WIDTH` and `PUI_CELL_TEXT` during canvas paint.
The size is 8–64 pixels. Expand tabs before drawing.

The IDE requests structured failures from the installed rad CLI with the
private `--studio-build` invocation. Normal command output is unchanged.
Both the compiler worker and the build pipe bound replies to 1 MiB.

Run the guest test with a stock image. It places a TypeScript fixture in
the user's home on a disposable image, creates a project with rad and checks
two files with a tab and a non-BMP character before each error. It repairs
both spans by typing in the IDE, verifies the saved bytes and launches the app.

```sh
PYTHONPATH=.:tools python3 tests/applications/check_studio_diagnostics.py build/gultall-system.img build/diagnostics --accel tcg
```

## Measuring completion latency

Run this on a disposable copy of the built image with KVM available.

```sh
PYTHONPATH=.:tools python3 tests/applications/check_studio_completion.py build/gultall-system.img build/completion --accel kvm
```

The driver injects a timing fixture into the guest copy. It enters keys at
the standard form event router and measures elapsed guest time until the
paint callbacks return. The measurement includes dispatch and painting,
and excludes USB input, compositor scanout and host screenshot latency.
Record machine details and acceleration alongside the JSON samples.
Keep TCG and hardware results separate.

Both projects start a fresh IDE. The fixture types `event` while the worker
warms and times the first period. It then varies the source ahead of the
receiver for 50 fresh warm requests. Each iteration times local filtering
and repeating the exact request separately. Inspect an unmodified desktop
as well to verify normal input, popup placement and readable details.

## Debugging

Click a line number in Code or press **F9** at the caret to toggle a
breakpoint. A breakpoint on a method or function declaration stops when
it is called, before its first statement. **F5** saves all
documents, checks the project, publishes the ordinary executable and
launches a private instrumented copy in another process. **Ctrl+F5**
runs an ordinary copy without probes. Both use the project's development
preferences. A restricted project cannot launch either way.

| Command | While debugging |
| --- | --- |
| Ctrl+Break | Pause at the next statement |
| F5 | Continue |
| F10 | Step over |
| F11 / Shift+F11 | Step into / out |
| Ctrl+G | Focus Immediate while paused |
| Shift+F5 | Stop, including during a blocked evaluation |

The Run button becomes **Stop** during execution. Use **Pause** to interrupt
a debug run. While paused, the toolbar offers **Continue**, **Step Over**,
**Step Into** and **Step Out**. The editor highlights the current line.
A read-only copy appears only if that source differs from the running version.

The Run menu also offers these commands. Output shows print messages, standard output and errors,
unmapped breakpoints, exceptions and expression results. Type JavaScript
in the field below Output and press Enter. Standard streams share a 64 KiB display limit per run. Expressions run with the
application's authority. Assignments affect the running program. A syntax
error leaves the same scope available. See the [debugger protocol](typescript.md#debug-sessions)
for statement and exception boundaries.

### Running source trial

Set a breakpoint inside a Button click handler with several statements.
Run, click the Button and insert two lines above the breakpoint in Code.
Step over. Compare the editable tab marked **Next run** with the amber
**Running** pane. The latter keeps the original text and highlights the
current statement. Stop, check the breakpoint line, then run again.
Record which line you expected to execute, whether the two versions
were easy to distinguish and whether stepping disrupted your edit.
