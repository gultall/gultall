# App Studio project trust

Choose **Open Restricted** when inspecting a project for the first time.
You can select, move, inspect and save components, edit TypeScript and
request compiler diagnostics. The status bar shows **Restricted**. Stock
controls use the installed toolkit. Unrecognized controls stay inert, with a
placeholder for each visual control. Their properties, additional fields and
event bindings survive a save. The designer still validates IDs, bounds,
parents, references and other v1 structural data. Saving can change JSON
formatting. A restricted save does not install or execute new control types.

**Trust Project** permits F5, Ctrl+F5 and **Run > Preview Component**. Each requires
a separate explicit action. Opening a trusted folder does not run project
code. **Cancel** or Esc dismisses the prompt without accepting the project.
Choose **Run > Project Trust** to change your decision at any time, including
to forget a previous approval. An IDE-created starter matching the template
on disk starts trusted. A folder action, command-line path, recent entry,
copied manifest ID or recovered source never grants trust on its own.

## What Studio remembers

Studio keeps a private record under `~/.app-studio-trust/` for each approved
location, separately from preferences and recovery. It compares the resolved
path, filesystem instance, directory inode and exact saved project inputs.
The short filename only selects a record to check. The record contains a
copy of those inputs, including source. Serialized records over 16 million
UTF-16 units and projects containing the trust directory use session-only
approval. Removing records with Studio closed makes it ask again on next
open. A changed mount identity may also prompt again.

Studio refreshes its record after checked saves. It verifies disk inputs,
directory identity and quarantine before preview and Run and again before
using the result. If another tool changed the project, reopen it to review
the changes. Studio will not silently adopt the new code. For quarantined
inputs use restricted mode. Trust does not clear quarantine. Like other
local project tools these checks assume the current account and private
state are under your control. They do not lock the checkout against
concurrent writers or change the behavior of direct shell commands such as
`rad run`.

## Preview a custom visual control

Select a custom component and choose **Run > Preview Component** or
Ctrl+Shift+P. The preview uses the current editor buffer for
`controls/<Type>.preview.ts`. For example, for a control with type
`Badge`, create `controls/Badge.preview.ts` with this standalone function.

```ts
export default function render(model = {width: 0, height: 0, properties: {}}) {
    const {width, height} = model;
    return {
        bounds: [0, 0, width, height],
        commands: [[0, 0, width, height, 0x28486f], [4, 16, "Badge", 0xffffff]]
    };
}
```

Use JavaScript-compatible TypeScript with one default function expression.
The child evaluates this expression directly. Type annotations, imports,
other module statements and asynchronous renderers are unsupported. Use
defaults for strict TypeScript inference. The example requires at least
5 × 17 pixels. This design-time protocol does not register runtime controls.
The compiler can still reject a project using unavailable components.

The function receives a JSON copy of width, height and properties. Return
the single rectangular hit area shown above and up to 128 local commands.
Use `[x, y, width, height, rgb]` for a filled rectangle wholly inside the
control or `[x, baselineY, text, rgb]` for clipped text up to 256 UTF-16
units. Coordinates are integer pixels and colors are 24-bit RGB. The IDE
owns hit testing and all design gestures. Application events stay disconnected.
Changing documents or editing drops the rendering. Late replies for an old
revision, selection, document or project are ignored.

Each request launches a disposable process under the current user's normal
permissions. This provides crash containment without an OS filesystem
sandbox. The child uses a fresh QuickJS context with no installed module
loader, file, process, native UI or application bindings. Its input pipe
carries only the renderer expression and model. Its result pipe carries JSON.
The child has a 16 MiB QuickJS heap limit, 512 KiB stack budget and a 250 ms
interpreter interrupt deadline. The parent watchdog retires the child after
two seconds of communication or on cancellation. Limits are 24,576 UTF-16
units of source, under 128 KiB of request data, 32 KiB of response data and
1 to 4096 pixels per dimension. On failure the placeholder remains and
edits stay available. Retry with the same command.

## Reproduce the checks

Run the first command against the bootstrapped SDK, then exercise the modal,
restricted round trip, marker, timeout, exception, stale response, successful
retry and external change on a disposable copy of a developer image.

```sh
qjs tests/applications/fixtures/trust.mjs /path/to/share/gultall
PYTHONPATH=.:tools python3 tests/applications/check_studio_trust.py IMAGE OUTPUT
```
