# App Studio project tools

The shared [TypeScript reader](../../userspace/studio/project.ts) and
[edit operations](../../userspace/studio/edit.ts) implement the
[version 1 examples](../design/app-studio-architecture.md#project-model).
They are source libraries for the IDE and rad. Build all three files together
in a clean directory using the [TypeScript bootstrap](typescript.md).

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
