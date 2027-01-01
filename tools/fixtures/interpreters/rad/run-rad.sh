rad new --console Pipe || exit 1
rad new Pipe && exit 2
mkdir Pipe/assets || exit 3
write Pipe/assets/value A || exit 4
echo 'import * as std from "std";' >> Pipe/main.ts
echo 'print(std.in.getline(), Package.resource("assets/value")[0]);' >> Pipe/main.ts
echo 'std.err.puts("child stderr"); Application.exit(23);' >> Pipe/main.ts
echo stream | rad run Pipe/Pipe.studio -- 'two words' > output 2> diagnostic
echo $? > status
echo 23 > expected && cmp expected status || exit 5
echo 'Hello, two words' > expected
echo 'stream 65' >> expected
cmp expected output && grep 'child stderr' diagnostic || exit 6
echo 'console pipeline passed'
mv Pipe/build preserved && ln -s ../preserved Pipe/build || exit 36
rad clean Pipe && exit 37
test -f preserved/Pipe || exit 38
mkdir Projects && rad new 'Projects/My Blank' || exit 7
cd 'Projects/My Blank' || exit 8
folder-action list . > actions || exit 9
grep 'Open in App Studio (default)' actions && grep 'Run Project' actions && grep 'Build Project' actions || exit 10
quarantine on . || exit 11
folder-action execute --name 'Build Project' . && exit 12
quarantine off . || exit 13
echo 'import {File} from "gultall/services";' >> main.ts
echo 'Application.updateDisplay(); File.writeText("../../shown","yes");' >> main.ts
echo 'if (scriptArgs[1] === "print") print("output");' >> main.ts
echo 'if (scriptArgs[1]) Application.exit(23);' >> main.ts
rad run || exit 14
clang ../../closed-output.c -o closed-output || exit 54
./closed-output || exit 55
test -f ../../shown && mv ../../shown first-run || exit 15
cp 'build/My Blank' prior || exit 16
cp forms/Document.ts saved || exit 17
echo 'export default class Document {}' > forms/Document.ts
rad check 2> broken && exit 18
grep 'missing or conflicting handler closeButton_click' broken || exit 19
rad run 2> cannot-run && exit 20
grep 'missing or conflicting handler closeButton_click' cannot-run || exit 21
test -f ../../shown && exit 22
cmp prior 'build/My Blank' || exit 23
cp saved forms/Document.ts || exit 24
echo 'stale run prevented'
cd ~ || exit 25
rad build 'Projects/My Blank' --release --output 'portable result' || exit 26
test -f 'portable result' || exit 27
folder-action execute --name 'Build Project' 'Projects/My Blank' || exit 28
write 'Projects/My Blank/build/keep' retained || exit 29
rad clean 'Projects/My Blank' || exit 30
test -f 'Projects/My Blank/build/My Blank' && exit 31
test -f 'Projects/My Blank/build/keep' && test -f 'portable result' || exit 32
cmp 'Projects/My Blank/forms/Document.ts' 'Projects/My Blank/saved' || exit 33
rad new --console Foreign || exit 34
mkdir Foreign/build || exit 39
cp preserved/Pipe Foreign/build/Foreign || exit 40
rad clean Foreign && exit 41
cmp preserved/Pipe Foreign/build/Foreign || exit 42
rad new Other || exit 43
mv Other/Other.studio Other/project.json || exit 56
cmp Other/forms/Document.form.json 'Projects/My Blank/forms/Document.form.json' && exit 44
cp 'portable result' 'Projects/My Blank/build/My Blank' || exit 45
rad clean 'Projects/My Blank' && exit 46
cmp 'portable result' 'Projects/My Blank/build/My Blank' || exit 47
echo 'print((await import("./hello.js")).name)' > Foreign/main.ts
echo 'export const name="hello";' > Foreign/hello.ts
rad build Foreign --output unexpected 2> dynamic && exit 48
grep 'main.ts:1:14: dynamic imports' dynamic || exit 49
test -f unexpected && exit 50
echo 'import {DocumentForm} from "./Document.generated.js";' > Other/forms/Document.ts
echo 'export default class Document extends DocumentForm { closeButton_click(i:string) {} }' >> Other/forms/Document.ts
rad check Other 2> signature && exit 51
grep 'forms/Document.ts:2:' signature && grep 'TS2322' signature || exit 52
rad new --console Browse || exit 53
mkdir BrowsePolicy && mv Browse BrowsePolicy/Folder || exit 35
echo 'Rad PASS'
