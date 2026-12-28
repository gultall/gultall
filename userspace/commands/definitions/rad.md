Run `rad new Notes` to create a graphical application or `rad new --console Echo`
for a console application. The directory must be new. Edit main.ts and the form
modules in that directory. Use explicit .js extensions when importing them.

The project defaults to the current directory. `rad check [PROJECT]` validates
saved inputs without running them. `rad build [PROJECT]` checks and writes an
executable to build/NAME. Use `--release` to omit source snapshots or
`--output PATH` to choose a caller-relative or absolute destination.

`rad run [PROJECT] -- ARGS...` rebuilds, then runs the new executable with
the given arguments, working directory and streams. The application runs
with your permissions. A failed build never launches an older executable.

`rad clean [PROJECT]` removes only the current default output for that project.
Keep custom outputs outside the source tree. Publishing requires native ext4.
