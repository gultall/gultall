Run `rad new Notes` to create a graphical application or `rad new --console Echo`
for a console application. The directory must be new. Edit main.ts and the form
modules in that directory. Use static imports with explicit .js extensions.
Dynamic imports cannot be packaged. Creating a project requires RDRAND
for fresh project and designer UUIDs.

New projects store JSON in NAME.studio. Pass the folder or manifest path
for an existing project. Legacy project.json files remain supported.
The project defaults to the current directory. `rad check [PROJECT]` validates
saved inputs without running them. `rad build [PROJECT]` checks and writes an
executable to build/NAME. Use `--release` to omit source snapshots or
`--output PATH` to choose a caller-relative or absolute destination.

`rad run [PROJECT] -- ARGS...` rebuilds, then runs the new executable with
the given arguments, working directory and streams. The application runs
with your permissions. A failed build never launches an older executable.

`rad clean [PROJECT]` removes only the current default output for that project.
Custom packages are marked separately and cannot replace default builds or
be removed by clean. Keep custom outputs outside the source tree.
Publishing requires native ext4.
