# Build a program in Gultall

[Boot the live desktop](../getting-started/building.md). Open Editor, enter the following program and save it as `hello.c` in your home directory.

```c
#include <stdio.h>

int main(void) {
    puts("Hello from Gultall");
    return 0;
}
```

Open Terminal and run these commands inside Gultall.

```sh
cd ~
clang hello.c -o hello
./hello
```

You should see `Hello from Gultall`. If compilation fails, check `pwd` and `ls` to confirm you are in the folder containing `hello.c`. The system volume starts read-only, so work in your home directory.

The [native toolchain](native-toolchain.md) includes headers, libraries and a linker. To build on the host instead, see [hosted C](hosted-c.md) and [Rust](rust.md). For a graphical program, start with [UI metadata](ui-metadata.md) and [launcher registration](launcher.md#register-a-program).
