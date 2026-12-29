# App Studio documents and recovery

A form and its TypeScript module share a document. Ctrl+S saves the active
document. Ctrl+Shift+S saves the project, including additions and removals.
Run saves everything before requesting a build. An error stops the request.
Switching tabs or views does not save or discard changes.

Ctrl+Z and Ctrl+Y undo and redo the active document's edits. A gesture can
change multiple files. For example, adding a handler changes both the design
binding and the source. Undo reverses both writes together. If a later edit
in a different affected document prevents a coordinated undo, undo that later
edit first. History is session-local. Old transactions expire after 512 steps
or eight million UTF-16 units of source history, retaining the latest edit.

## After an interruption

App Studio periodically replaces a private recovery file beneath
`~/.app-studio-recovery/`. The lookup key is derived from the resolved
project path. The full path and manifest are checked before use. An edited
or moved manifest can prevent automatic recovery. Preserve the private file
if you need to inspect it manually. Recovery data may include source code.

Reopen the original project. Inspect the affected paths in the prompt.
**Save** restores edits into memory. Use Save All once you have reviewed
them. **Discard** removes recovery data and keeps the last saved state.
**Cancel** leaves the recovery file in place and cancels the open.
If the IDE detects a newer file on disk it retains that version and refuses
to overwrite it on save. Preserve the unsaved edits before reopening or
resolving the external change.

## Publication protocol

- The session records the exact previous and edited strings of changed
  source and design files. A missing file uses a distinct null value.
  Assets are outside this text transaction.
- A complete generation includes all dirty buffers, the pending save set,
  the project location and its manifest. The IDE stages the whole record
  and replaces it in one checked operation before creating the temporary
  project marker `.studio-saving`. Recovery files and individual sources
  have a 64 MiB readback limit. A generation too large to reopen fails
  before project publication.
- The IDE checks each prior file, stages replacements beside their targets
  and checks file identity on publication. It removes the marker after all
  writes, then retires committed entries. Save Active leaves other buffers
  in recovery. On failure, completed changes are reversed in reverse order.
- The CLI rejects a pending marker at either boundary of the project scan.
  After an interrupted save, Restore and Discard both undo the matching
  partial writes before consuming the user's choice. Only files that still
  match the pending contents are rolled back. A failed rollback retains the
  marker and recovery file for retry. App Studio closes the project in
  this case. Reopen it to recover all edits captured before the save.
- These checks do not lock out other processes. Avoid simultaneous writers
  to one project. In particular, an in-place write racing a checked rename
  is outside this protocol. Recovery protects against process interruption.
  No power-loss durability guarantee is implied.

## Reproduction

Run the host fixture with the bootstrapped QuickJS and absolute path to
the toolkit. It injects disk-full and external-change failures and checks
undo, rollback, retry, conflict, save scopes and recovery cancellation.

```sh
qjs tests/applications/fixtures/recovery.mjs /usr/share/gultall
PYTHONPATH=.:tools python3 tests/applications/check_studio_recovery.py \
    build/gultall-system.img build/recovery-check --accel tcg
```

The guest test copies the disk and replaces only the IDE entry script
on that copy. It exits the actual IDE process immediately after a snapshot,
then immediately after publishing a form definition before its paired
module. It verifies that rad refuses the incomplete project and that two
later launches can restore, save and reopen the result.
