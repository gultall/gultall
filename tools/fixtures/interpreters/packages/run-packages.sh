mv earlier renamed || exit 1
echo stream | ./renamed 'two words' '' > got 2> diagnostic
echo $? > status
echo 23 > expected && cmp expected status || exit 2
echo 'console ✓' > expected && cmp expected got || exit 3
echo diagnostic > expected && cmp expected diagnostic || exit 4
./release 2> failure && exit 5
grep 'deps/error (1).ts:12' failure || exit 6
./future 2> failure && exit 7
grep 'requires package format 2, available 1' failure || exit 8
./api 2> failure && exit 9
grep 'requires runtime API 2, available 1' failure || exit 10
rad-runner renamed && exit 11
acl edit launch --owner rwm || exit 12
./launch && exit 13
acl edit launch --owner rwxm || exit 14
quarantine on launch || exit 15
./launch && exit 16
quarantine off launch || exit 17
test -f opened && exit 18
mkdir folder && mv launch folder/Notes || exit 19
shell -c 'sleep 1 && mv on-disk gone' | ./on-disk > got || exit 20
echo 81 > expected && cmp expected got || exit 21
