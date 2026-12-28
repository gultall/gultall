clang sample.c -o sample || exit 1
qjs probe.mjs | ./sample > samples.json || exit 1
qjs check-samples.mjs || exit 1
qjs -m instances.js || exit 2
qjs /usr/share/typescript/worker.mjs controls.d.ts notes.ts < requests.jsonl > replies.jsonl || exit 3
qjs check-replies.mjs || exit 4
echo 'export const greeting: string = "Hello";' > greeting.ts || exit 5
qjs /usr/share/typescript/bootstrap.mjs greeting.ts || exit 6
qjs -m greeting.js || exit 7
echo 'TypeScript PASS'
