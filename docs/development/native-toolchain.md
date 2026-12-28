# Native C and C++ toolchain

The founder selected Clang and LLD for native C and C++ development.
The standard system image places `clang`, `clang++`, `ld.lld` and `llvm-ar`
in `/bin`. Clang supplies the X86 integrated assembler and compiler
headers. The SDK supplies the mlibc headers and startup objects, compiler-rt
builtins, and one shared libc++ with libc++abi and libunwind. The compiler
selects `x86_64-unknown-gultall`, the mlibc startup objects, eager
binding, RELRO and the M46a interpreter at `/lib/ld.so`. Packaged tools
use the system library directories. It emits PIE
executables and ELF shared libraries. LLD writes regular outputs through an
exclusive temporary file and publishes them by rename with the requested
output permissions. The previous file stays available if preparation fails.
Clang leaves publication and cleanup of the final link output to native LLD.
[Accepted dynamic ABI](../design/dynamic-loading.md)

## Build the system image

`just build`, `just build-system` and `just flash` use the same system
build. The live system and the install archive both include the tools.
The first build downloads the pinned sources to `build/developer-sources/`,
verifies their SHA-256 hashes and cross-builds against the system mlibc
sysroot. For an offline bootstrap, put `llvm-project-22.1.0.src.tar.xz`
and the nine archives named in the developer source pins in that directory.
Subsequent builds reuse completed stages under `build/`. The host needs
CMake, Ninja, Make, patch, GNU m4 and the Clang/LLVM tools.

[LLVM 22.1.0 source release](https://github.com/llvm/llvm-project/releases/tag/llvmorg-22.1.0)
[Developer tool source pins](../../config/toolchains/developer/sources.json)

```sh
just build
just test toolchain
just test toolchain --tools-only --output build/developer-tool-qualification
```

The image is `build/gultall-system.img`.
The tool build enables only the X86 code generator. The SDK's initial
libc++ configuration includes the pthread API, C++ ABI and unwind runtime.
The locale messages facet uses libc++'s fallback for platforms without
POSIX message catalogs. Hosted compiler-driver links target dynamic PIE and
shared libraries. The existing host build still supplies static Gultall
binaries.

## Native build and code generation tools

| Commands | Use in Gultall |
| --- | --- |
| `samu` | Run incremental `build.ninja` builds through the native shell. The current port runs one job at a time. |
| `lua`, `luac` | Run Lua or compile scripts to bytecode. The SDK also provides headers in `/usr/include/lua` and `/usr/lib/liblua.a`. |
| `re2c`, `flex` | Generate scanners from re2c specifications or Lex/Flex `.l` files. Flex calls the bundled GNU `m4`. |
| `byacc`, `yacc`, `lemon` | Generate C parsers from Berkeley Yacc or Lemon grammars. |

The image build bootstraps the binaries so they are available at first boot.
To compile Samurai from its installed source in Gultall, run these commands
from a writable directory.

```sh
samu -f /usr/share/samurai/rebuild.ninja
./samu-rebuilt --version
```

The developer-tool qualification also uses Samurai to generate, compile and
run parsers and checks that changing one lexer specification rebuilds only
its scanner and client. The Lua check compiles and executes bytecode.

## Compile and link in Gultall

Run these commands from a writable directory containing `main.c`,
`widgets.c` and `inspect.cpp`.

```sh
clang -c main.c -o main.o
clang -fPIC -shared widgets.c -Wl,-soname,libwidgets.so -o libwidgets.so
clang main.o -L. -lwidgets '-Wl,-rpath,$ORIGIN' -o main
./main
clang++ -std=c++20 inspect.cpp -o inspect
./inspect
```

A compile-and-run configuration probe can use the existing shell's
`clang conftest.c -o conftest && ./conftest`. Use `test`, `shift` and multiline `if` for conditional builds or staging.
See the [shell manual](../../userspace/commands/definitions/shell.md) for the
script grammar and argument forwarding rules.

The native `gultall_native_process_id()` function in `<sys/gultall.h>`
returns the current boot-local process ID. Use `getpid()` from `<unistd.h>`
for the hosted ID that matches `posix_spawn()` and `waitpid()` in the parent.
Use `man clang`, `man lua` and `man samu` for the installed port manuals.
POSIX-001
DOC-003
