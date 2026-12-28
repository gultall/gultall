rad new --console Pipe || exit 1
rad new Pipe && exit 2
mkdir Pipe/assets || exit 3
write Pipe/assets/value A || exit 4
echo 'import * as std from "std";' >> Pipe/main.ts
echo 'print(std.in.getline(), Package.resource("assets/value")[0]);' >> Pipe/main.ts
echo 'std.err.puts("child stderr"); Application.exit(23);' >> Pipe/main.ts
echo stream | rad run Pipe -- 'two words' > output 2> diagnostic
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
rad run || exit 14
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
rad new --console Browse || exit 34
mkdir BrowsePolicy && mv Browse BrowsePolicy/Folder || exit 35
echo 'Rad PASS'
