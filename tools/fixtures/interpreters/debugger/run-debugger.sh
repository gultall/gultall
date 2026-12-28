clang client.c -o client || exit 1
qjs emit.mjs || exit 2
./client || exit 3
