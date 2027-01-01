# App Studio project tools

The shared [TypeScript reader](../../userspace/studio/project.ts) and
[edit operations](../../userspace/studio/edit.ts) implement the
[version 1 examples](../design/app-studio-architecture.md#project-model).
They are source libraries for the IDE and rad. Build all three files together
in a clean directory using the [TypeScript bootstrap](typescript.md).

## Create and run

On a system image with the developer tools installed, try

```sh
rad new Notes
rad check Notes
rad run Notes
rad build Notes --release --output ./Portable
./Portable
rad clean Notes
rad new --console Echo
rad run Echo -- 'two words'
```

Each starter has a new UUID and an editable main.ts. Choose a new directory.
Use a project path or run from its directory. Checks read saved files, include
all TypeScript inputs and check the design bindings without executing the
application. Keep source and JSON in UTF-8. Put opaque assets under assets/.
For example, `Package.resource("assets/photo")` returns a Uint8Array. Resource
names are checked against the snapshot. Use static imports with explicit .js
extensions. Import each form from the entry or another reachable module.
Only statically reachable modules enter the executable.

Studio and rad check that numbers in the manifest, forms and control
definitions keep their decimal value when saved. The reader reports the
location of any value that would round, even in unrecognized metadata.
Store long vendor IDs as strings, for example `"9007199254740993"`.
Equivalent spellings such as `1.20e2` and `120` are accepted.

The graphical starter's forms/Document.ts exports a default class derived
from DocumentForm. The compiler supplies its sibling Document.generated.ts
in memory. Each instance gets fresh controls with typed fields and event
handlers from the design. Use the [Standard palette](../../userspace/studio/ui/palette.ts)
for events and properties. Generated members and the rad.generated.d.ts
runtime declarations are reserved. The designer stores nonvisual components separately from visual children.
Local UserControl hosting, actions and Notepad are separate work.

A build produces [one executable](studio-packages.md) in build/NAME, using
the manifest name. A release omits source snapshots. Use `--output` for a
path relative to the caller or an absolute path. Keep custom outputs outside
the project. The destination directory must already exist for custom paths.
Publication uses conditional rename on native ext4. The initial file grants
access only to its owner. Replacement preserves its ACL. The producer
marker and project UUID distinguish previous outputs from unrelated files.
Clean removes only a matching default output. Neither operation replaces
a marked executable under quarantine.

Run performs a fresh build, forwards arguments after `--`, inherits the
caller's working directory and streams and returns the child's exit status.
A failed build leaves the old executable alone and does not run it.
Run only trusted applications. New projects include [folder actions](../using/folder-actions.md)
for Run Project, Build Project and the default Open in App Studio.
The latter uses `rad open` to invoke /bin/app-studio. Choose Open Contents
to browse the project.

## App Studio workspace

Launch App Studio from Programs or run `app-studio`. On **New**, enter a
project name and choose a parent folder. **Create** makes a new directory
with Form1, an editable main.ts and a form module importing MessageBox.
New projects store JSON in a file named after the project, such as `Notes.studio`.
Double-click it in File Manager or choose **Existing** and browse to its folder.
Older projects keep working with `project.json`. To enable double-click opening,
rename that file to `Notes.studio` while Studio is closed. Keep exactly one
manifest in the project folder. Form and control files keep their JSON names.
**Recent**
lists the last ten project folders opened by this user. If one has moved,
use **Existing** to open its new location. Ctrl+Tab cycles chooser pages.
Escape leaves the workspace open. Ctrl+N and Ctrl+O bring the chooser back.
Running `app-studio PROJECT` skips the chooser. Review the
[project trust prompt](studio-trust.md) before running an external project.
Choose **Open Restricted** to inspect or edit it without running code.
See the [designer walkthrough](studio-designer.md) for editing and running.

Each project occupies one window. Double-click a form in Project to open
its designer or a standalone module to open its code. The form and its
TypeScript module share one row and one tab. Select a row and use **Code**
(F7) or **Design** (Shift+F7), or right-click the row for both commands.
F12 switches the active form view. Ctrl+Tab cycles documents.

Click **−** to collapse a pane. Toolbox leaves a labeled strip on the
left. Project and Properties each keep a header on the right. Output
keeps its header below the document. Click **+** to restore the pane,
or use the matching command in **View**. A check marks an expanded pane.
Tab to a header and press Enter or Space to toggle it with the keyboard.

Drag a divider to resize a pane, or focus the divider and use the arrow keys.
The workspace remembers your layout per user, including expanded sizes
while panes are collapsed. It adapts to smaller displays without changing
your preferred sizes. In a short window, the Project list uses the space
occupied by its command buttons. Use the Project menu and the list’s
keyboard shortcuts until the buttons fit again.

Choose + Form or + Unit to add another form or a plain TypeScript module.
The workspace leaves main.ts alone. Before running, import the new form
from main.ts or another reachable module, for example
`import "./forms/Form2.js";`. **Project → Remove** and the trash button both
use the selected Project row, even when another tab is active. Removing
a form deletes both files on save. Removing a standalone source file
deletes just that module. Update references
in your code. Keep the entry module and at least one form.

Ctrl+S saves the active document, including both files of a form.
Ctrl+Shift+S saves all changes. F5 also saves all before building.
Ctrl+W closes a tab. Closing a dirty tab or project offers save, discard
and cancel. See [recovery](studio-recovery.md) for interrupted sessions.
Save checks
the original contents of each edited file. On failure it attempts to undo
earlier writes and keeps editor buffers available. There is no cross-file
transaction. Avoid concurrent changes and keep backups.

### Bootstrap

`just build` compiles the [workspace sources](../../userspace/studio/ide)
headlessly using the same pinned QuickJS and TypeScript tools as the public
controls. The [bootstrap](../../tools/toolchain/studio_ui.py) flattens the
project, UI and IDE modules into /usr/share/gultall and leaves the TypeScript
sources there. The native app-studio executable loads studio.js from that
directory. It treats project files only as inputs. F5 requests a separate
rad build and launches a private [debug session](studio-editor.md#debugging) on success.

Forms can set initialBounds to [frame X, frame Y, client width, client height]
before show. Saved geometry takes precedence. placement() queries the normal
window geometry. showGrouped(document, tool) joins a live document's group.
The default is a modeless document. Pass true for a floating tool. Closing
a document leaves its siblings live. Applications must close the remaining
tools on exit. A form's onKeyDown can return true to consume a shortcut
before routing it to the focused control.

## Build clients

The [shared pipeline](../../userspace/studio/rad/pipeline.mjs) is installed
under /usr/share/rad. Use `await execute(host, options)` with operation new,
check, build, clean or run, root and optional console, release, output and
args. The [command host](../../userspace/commands/hosted/rad.c) supplies
snapshot traversal, exclusive creation, UTF-8 encoding, publication and
launch. An IDE can drive this client as a subprocess. For direct analysis use
`await compile(host, files, assets, release)` with the text map below, a
Map of ArrayBuffers keyed by asset path and an encode function returning
a UTF-8 ArrayBuffer. The result contains the manifest and package chunks.
Validation and compiler errors can carry a diagnostics array. The CLI prints
one-based line and column numbers to stderr.

The command skips build/ and hidden entries outside assets/. Avoid links
and concurrent edits during a build. Individual inputs are read once and
directory identities checked during descent. There is no transaction across
the source tree. Native traversal limits nesting to 128 directories for
stack space and each input to the 64 MiB package payload limit.

Run `just test interpreters --only rad --accel tcg --output build/rad-run`
to exercise both starters, streams, a broken and repaired binding, stale
output prevention, custom release output, clean and File Manager policy.

## Opening a snapshot

Call `openProject(files, symbols)` with a Map of UTF-8 text buffers keyed by
canonical project-relative path. For binary assets include the path and an
empty string. Enumerate regular files under the selected project root and
check filesystem containment including symbolic links before reading.
The reader does no disk access. It rejects absolute paths, backslashes,
colon, control characters and empty, dot or parent segments. The returned
module and asset sets exclude generated build files.

* Supply public event keys from the component registry through
  `symbols.events(type)`. Return an empty array for types without events
  and undefined for unknown types. Form and UserControl are the root types.
* Use the same buffer revision in the compiler worker. Request
  `{"op":"handlers","path":"forms/Document.ts","revision":0}` and cache
  the returned public instance method names for `symbols.handlers(path)`.
  Convert null to undefined for a missing default class, including a
  type-only export. This checks
  membership without evaluating code. Checking event signatures against
  generated declarations belongs to the build pipeline.
* On failure the first diagnostic in `error` has a path, message and
  zero-based line, column and offset in UTF-16 units. Missing fields
  point at the enclosing object. On success use `value` for the graph.

## Files and identity

Both graphical and console manifests require an explicit project-relative
entry, a UUID, format and runtimeApi 1 and empty dependencies. For template
creation pass 16 fresh random bytes to `freshId` for each new UUID.
Write the entry source once during creation. Keep the project UUID when
renaming or copying a project. A UUID grants no authority.

Each forms/*.form.json or controls/*.control.json owns a module relative
to its directory. For example, a module named Document.ts in
forms/nested/Document.form.json resolves to forms/nested/Document.ts.
Both use the same design structure. Names of local control definitions
can be used as child types. Cycle checks follow both children and
components. Child order sets stacking while tabIndex is independent. Optional
components hold nonvisual items such as
`{"id":"a1","name":"clear","type":"Action","properties":{"text":"Clear"}}`.
A visual child's optional action field references that ID. Bind execute on
a1 to a handler on the module's default class. Properties are JSON objects
whose type-specific checks belong to the component registry.

A form may include an `appearance` object, for example
`{"fontSize":18,"foreground":"text","background":3163488}`. Child controls
store each override directly in `properties`. Omit a key to inherit from the
nearest ancestor that sets it. In TypeScript, use `this.appearance` for
the form. Control names such as `background` remain available. As with
`title`, a control or method called `appearance` conflicts with the form
property. Rename it before building. Assign fields directly on
controls and use `undefined` to clear an override.

```ts
this.appearance.fontFamily = "JetBrains Mono NL";
this.panel1.foreground = "focus";
this.label1.foreground = 0x63e8c3;
this.label1.bold = true;
this.label1.foreground = undefined;
```

The system face is Source Sans 3. Unknown families fall back to it.
JetBrains Mono NL uses one fixed cell per Unicode scalar. The default
`fontSize` is 15 pixels and the range is 8–64. The toolkit synthesizes
`bold` and `italic` from the shipped regular faces and draws `underline`
and `strikethrough` using the same text advances. Colors accept integer
RGB values from 0 to 0xffffff or the system names `window`, `field`,
`text`, `accent` and `focus`. Without a color override the stock painter
retains its own background, including transparent labels. Shape uses
its existing `color` for the drawing.

Use `place(files, symbols, {path, control, parent, index})` within one
design. Pass IDs and the final zero-based index. Parent may be the design
ID. Add a copy function returning fresh IDs for paste. It duplicates the
subtree and its bindings, preserving shared actions and handlers. Placement
failures leave the snapshot untouched. Adjust parent-relative geometry
separately. The caller owns persistence and undo. Overlay the writes from
`serialize(project)` on the input and reopen before committing other edits.
Only manifest and design files are serialized. TypeScript stays developer-owned.

## Reproduction

On a system image containing the TypeScript SDK run
`just test interpreters --only studio --accel tcg --output build/studio-run`.
The driver stages the current sources and compiler adapter in a disposable
user home. The [fixture](../../tools/fixtures/interpreters/studio/studio.mjs)
compiles and runs on Gultall, saves and reopens two forms and exercises
invalid input. The component event registry is a test fixture.
