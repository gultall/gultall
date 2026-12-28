qjs /usr/share/typescript/bootstrap.mjs json.ts project.ts edit.ts || exit 1
ln -s /usr/share/typescript/typescript.js typescript.js || exit 2
mkdir forms controls || exit 3
qjs studio.mjs || exit 4
