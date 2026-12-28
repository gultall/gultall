# Gultall App Studio

Product specification for [graphical application development #1](https://github.com/gultall/gultall/issues/1)
and [the designer and runner #13](https://github.com/gultall/gultall/issues/13).
Read the [architecture](app-studio-architecture.md) for implementation contracts.
The child issues of #13 track delivery. This document describes intended behavior.
It does not imply that the features ship today.

## Release scope

App Studio lets a developer build a native-looking desktop program visually,
write ordinary TypeScript, debug it and copy one executable to another Gultall
installation. A console project uses the same editor, debugger and build tools.
The IDE itself should eventually be editable and buildable this way.

P0 means required for the first usable release. P1 is committed follow-up work.
Keep the extension points possible from the first build. P2 identifies later
enhancements. Priorities for individual editor features are a working plan.
The exact API spellings, shortcuts, file schemas and implementation choices
marked as proposals remain open to founder review.

| Area | P0 | P1 | P2 |
| --- | --- | --- | --- |
| Projects | GUI and console, local modules and UserControls, three templates, `rad` | Code and component libraries, project groups | IDE extensions and configurable external tools |
| Design | Real controls, inspector, actions, Canvas, trusted isolated component rendering | Custom widgets with their own drawing and input, standard control extensions | Interactive preview without app logic, comprehensive skinning |
| Editing | Completion, diagnostics, definition lookup, parameter hints, indentation, highlighting, find and replace | Folding, project search, rename, references, formatting | Multiple cursors and version control integration |
| Debugging | Breakpoints, pause, continue, stop, stepping, Immediate window, output and uncaught exceptions | Locals and call stack views | Watches, Break on All Exceptions, Edit and Continue |
| Runtime | System toolkit, settings, icons, resource access, Unicode, sync and async APIs | Workers, recent documents and property persistence options | Additional customization as warranted |

Localization is out of scope. Keep Unicode text intact. The graphical IDE,
not the command line, manages project contents and edits forms.

## First project

Create **Blank Application**, **Console Application** or **Notepad**. Each
gets a fresh application ID and ordinary editable `main.ts`. Generate the
entry point once. Never silently regenerate it after the developer changes it.
Notepad is a working example with File, Edit, Format and Help menus, shared
actions, a multiline body, Open, Save and Save As, modified tracking, closing
confirmation, word wrap, font selection, modeless Find, line and column status
and About. Console Application demonstrates arguments and standard streams.

For a blank application, open a slim menu and toolbar across the top, Toolbox
on the left, Form1 in the center and separate Project and Properties windows
stacked on the right. Use native Gultall controls and the desktop theme. Each
window moves independently. Switching to another app hides floating tools,
leaving forms and code visible. Returning raises the group and restores focus.
Keep tools out of the way of the separately running program.

1. Drag a button from the toolbox, or select the tool and draw its bounds.
   Double-clicking a toolbox item inserts a default-sized instance.
2. Set its name to `clearButton` and text to Clear. Add a multiline field
   named `body`. Resize the form and check its anchors.
3. Double-click the button on the form. Leave the form visible and open its
   source in a separate window. Object and event dropdowns select the existing
   handler or create a typed stub exactly once in that form's module.
4. Write `event.form.body.text = ""`. Run with F5. Try two instances and
   verify that only the invoking document clears.
5. Rename the button. Offer to rename its handler. Either answer keeps the
   connection. Undo restores the old design and any paired code edit.
6. Build, copy only the executable to a compatible installation and launch
   it from File Manager and the shell. The destination needs the system runtime.

## Designer

Design mode intercepts selection, dragging and editing. The same controls
paint and lay out the form in design and execution. Ordinary form handlers stay
inactive while designing. F5 runs the real program. A separate interactive
preview that discards changes and skips business logic can wait until P2.

Use a dotted grid, configurable snapping with temporary bypass, resize handles,
keyboard nudging, multiple selection, alignment, distribution, reparenting and
explicit tab order. The inspector follows selection. Offer alphabetical and
categorized Properties, an Events tab, property help and appropriate value
editors. Apply edits live. Show common properties for multi-selection, indicate
mixed values and change only the edited property. Events offer compatible
handlers or create one on double-click.

Coordinates are parent-relative pixels. Support edge anchors, alignment
(none, top, bottom, left, right, client), minimum and maximum size, auto size,
margins and container padding. Recompute layout when the design surface resizes.
Show nonvisual components as selectable icons in a tray below the form.

The initial palette groups related controls. Deliver these in working families
and exercise them in real projects.

| Group | Components |
| --- | --- |
| Standard | Label, Button, TextBox, Memo, CheckBox, RadioButton, ComboBox, ListBox |
| Containers | Panel, GroupBox, TabControl, Splitter, FlowPanel, GridPanel |
| Display and drawing | ListView, TreeView, DataGrid, Image, Shape, Canvas |
| Input and feedback | SpinBox, Slider, DatePicker, TimePicker, ColorPicker, FontPicker, ProgressBar, ScrollBar |
| Commands | MenuBar, PopupMenu, ToolBar, StatusBar, Action |
| Nonvisual | Timer, OpenDialog, SaveDialog, FolderDialog, Clipboard, ImageList |

Menu editing happens on the form. Add an item through **Type Here**, drag
to reorder, inspect properties or double-click to edit its handler. A Save
action can supply caption, shortcut, icon, hint, enabled, visible and checked
state to a menu item, context item and toolbar button. Ctrl+S invokes it once.
Built-in editing actions follow the focused control.

## Components and resources

Canvas supports free drawing, text, images, clipping, invalidation, focus,
keyboard and pointer input. A UserControl is composed on a windowless design
surface with its own tray. Declare public properties, methods and events in
code. Saving a valid component makes it available in the project toolbox.
Allow nested composition. Report cycles with the path to the offending control.
The same public framework must suffice to implement the standard library.

The resource manager imports, renames and removes images, icons, fonts and
arbitrary files. Show previews where meaningful. Offer project resources and
standard system icons in the inspector and through typed names in code, such
as `Resources.images.logo` and `SystemIcons.save`. A broken reference is
a build diagnostic with a link to its use.

Opening an unfamiliar project offers **Trust Project**, **Open Restricted**
and **Cancel**. Explain that components can execute code. Restricted mode
permits editing source, inspecting forms and using stock controls. Preserve
custom component data behind placeholders. Require an explicit trust decision
before running project code. A component crash leaves the designer usable.

## Editor and recovery

Use one source file per form with ordinary TypeScript navigation and a visible
route back to the selected control. Allow adding and removing project files.
Make compiler diagnostics navigable by mouse and keyboard. Keep conventional
menus alongside shortcuts. A user need never invoke a command palette.

Ctrl+S saves the active document, Ctrl+Shift+S saves all. Each document has
undo and redo. Treat a drag, multi-edit or coordinated binding and code change
as one reversible operation. Show conflicts before replacing externally
changed files. Report failed writes with the affected path and keep edits.

**Save all before running.** F5 stops on a save failure, checks and builds
the saved project, then starts a separate process. Never silently launch an
older build after a failure. Periodic recovery snapshots cover unsaved code,
forms and project changes. After a crash offer restore, inspect or discard.
Restoring creates dirty documents and preserves the last explicit saves.

## Debugging

| Proposed shortcut | Command |
| --- | --- |
| F5 / Ctrl+F5 | Debug or continue / run without debugging |
| Shift+F5 / Ctrl+Break | Stop / pause |
| F9 | Toggle breakpoint |
| F10 / F11 / Shift+F11 | Step over / into / out |
| Ctrl+G | Immediate window |

Break at original TypeScript locations. Show console output and let the user
read and change locals, call functions and inspect the event and form in the
paused scope. A bad expression reports an error and keeps the prompt usable.
Resume observes edits. Break on uncaught exceptions with the failing source
and scope available. Continue through caught exceptions by default.

**Usability experiment.** Allow editing during execution. Keep the launched
source snapshot, label divergent editors and show the exact running revision
when a breakpoint hits. Changes take effect on the next run. Review this with
a developer who inserts lines above a breakpoint and then steps through the
old code. Revisit the interaction if they cannot tell which version is running.

## Application behavior

A new document window has independent controls and state. Modeless windows
stay interactive. A synchronous `dialog.showModal(owner)` returns a result.
`await dialog.showModalAsync(owner)` is the explicit asynchronous option.
Keep unrelated windows usable, repaint all windows and restore focus after
dismissal. Escape must never trigger a destructive default. Closing an owner
closes its dialogs. Exit when the last independent window closes or through
`Application.exit(status)`. Honor closing handlers and cancellation.

Basic file, preferences and dialog workflows work synchronously. Offer async
variants for lengthy work and async networking. `Application.updateDisplay()`
refreshes layout and paint only. `Application.processEvents()` permits
reentrant dispatch, including eligible timers and input.

Preferences use ordinary JavaScript objects with defaults. IDE runs get separate
development preferences, an option to share normal settings and a reset command
limited to development settings. Moving or rebuilding a project preserves identity.

## Distribution and acceptance

Offer **Open in App Studio**, **Run Project** and **Build Project** through
folder actions. Keep **Open Contents** and respect the user's double-click
and quarantine policies. A built GUI or console application is one executable
file with no required extension. The OS supplies the runtime and standard library.

Repeat the [#13 demonstration](https://github.com/gultall/gultall/issues/13)
on the ThinkPad using Notes built visually. Open two documents with different
text and a modeless Find window. Dismiss deletion with Escape, check both texts
and focus, then confirm and change only the invoking document. Trigger a handler
failure, locate its TypeScript line, fix it and rerun. Transfer just the package
to a compatible KVM system. Launch from both desktop and shell, use Find and
the confirmation dialog and save without the project or IDE. Also run a console
package through a pipe and verify arguments, error output and exit status.
Record the revisions, machines, artifacts and any untested paths.
