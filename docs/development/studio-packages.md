# App Studio executables

Transfer one executable file and launch it by path, for example
`./Notes "trip notes"`. File Manager opens a graphical program directly
and a console program in Terminal. The filename and suffix are arbitrary.
Grant read and execute access only to users who should run it. The normal
quarantine checks apply. The package ID identifies a project and grants no
authority. Application code runs with the caller's permissions.

## Runtime

The [boot registry](../architecture/syscalls.md#calls-7576-and-registered-executable-formats-m48a)
selects the system ELF [rad-runner](../../userspace/commands/hosted/rad-runner.c).
It reads the admitted executable with call 76, including resources requested
after a rename. Direct invocation lacks a snapshot. File Manager reads the
manifest only to choose a presentation. Its read cannot authorize execution.

The runner owns one QuickJS context and uses the
[application pump](quickjs.md#application-dispatch). `scriptArgs[0]` is
the requested display path. The remaining arguments, current directory,
environment, streams and job belong to the original invocation.
`Application.exit(status)` sets the result. A failed validation or unhandled
exception returns 1. Stderr includes mapped source locations where available.
`Package.projectId` is read-only. `Package.resource(path)` returns a fresh
Uint8Array for a form, asset or icon.

Static imports resolve within the package, including leading ./ and ../
segments and optional .js extensions. Use `std` for QuickJS standard I/O
and `gultall/ui` and `gultall/graphics` for the system toolkit. The
`gultall/` namespace is reserved. The loader has no fallback to files
beside the executable. Every packaged JS module must be reachable by static
imports from the entry. The runner compiles and resolves the graph before
running initializers. Computed imports are checked when requested. The
loader policy does not limit the caller's normal filesystem access.

## Format 1

The first eight bytes are ASCII `GULTAPP!`. Two little-endian unsigned
32-bit words give the format number and index byte length. UTF-8 JSON
follows, then uncompressed payload bytes. The following index describes
a single module whose exact bytes are `print(42);` without a final newline.

```json
{
  "manifest": {
    "id": "a19c26c1-3f22-4a6e-98ac-130cbe1d5484",
    "name": "Answer", "version": "0.1.0",
    "type": "console", "runtimeApi": 1
  },
  "entry": "main.js",
  "files": [
    {"path": "main.js", "kind": "module", "offset": 0, "length": 10,
     "source": "main.ts", "lines": [11]}
  ]
}
```

* The manifest carries the project UUID, nonempty name and app version,
  graphical or console type and minimum runtime API. The entry must name
  a module. Optional top-level `icon` names an icon record.
* File offsets start at the payload. Each range uses nonnegative integral
  byte counts. Ranges must cover the payload exactly once without gaps.
  Duplicate keys and paths are invalid. Paths are relative, slash-separated
  and case-sensitive. Empty, dot and parent components, backslashes,
  control characters and colons are invalid.
* Module records contain UTF-8 ES module text with a .js path. Keep the
  original source path and one positive original line number per emitted
  line, counting a terminal blank line. A release can omit original sources.
  Including any `source` record enables debug snapshot checks. Include every
  referenced UTF-8 source and keep mapped lines within the snapshot.
* A `form` contains UTF-8 version 1 [design JSON](studio-projects.md).
  Its relative module names an original module source. IDs must be unique
  across all designs and distinct from the project UUID. Actions and event
  sources must resolve within their design. Checking class members, types
  and event signatures against developer source belongs to the compiler.
  `asset` and `icon` contain opaque bytes.
* To bound parsing and retained data, the index is limited to 1 MiB and
  payload to 64 MiB. These limits leave room for small applications with
  many thousands of mapped lines and binary resources. They do not
  guarantee memory availability.

The supported format and runtime API are both 1. They evolve separately
from one another and from the application version. Preserve API 1
semantics on compatible updates. Unsupported requirements report both
required and available versions. The [fixture producer](../../tests/languages/packages.py)
is independent of the runtime reader and remains an API 1 compatibility
test. There are no prior released package schemas.

## Guest checks

Run `just test interpreters --only packages --accel tcg --output build/packages`
on a standard system image. The driver transfers fixtures to a disposable
user volume, removes qjs, clang and typescript.js from the target, runs the
shell checks, then double-clicks the renamed application in File Manager.
Include `--only package-ui` to exercise a system Form and Button on an image
with the window bindings and toolkit installed. Combining these checks with
other interpreter cases preserves the development tools for those cases.
