#!/usr/bin/env python3
"""Run with bootstrap qjs and a staged /usr/share including the compiled IDE."""
import json
from pathlib import Path
import subprocess
import sys


FORM = 'forms/Example.ts'
DESIGN = 'forms/Example.form.json'
SOURCE = '''import {ExampleForm} from "./Example.generated.js";
export default class Example extends ExampleForm {
  send_click(event: import("gultall/ui").Bound<{type:"click"}> & {form:Example}): void {
    const unrelated={send:1}; const value="send_click";
    event.form.body.text = "🐻"; this.send.text = helper(5);
    const go = 2, go_click = 3;
    const {send, send_click} = this;
    send.text = helper(go);
  }
}
function helper(n:number):string{return String(n);}
'''
MAIN = '''import Example from "./forms/Example.js";
const app=new Example(); app.body.text="go";
export function standalone() {throw Error("never execute user code");}
standalone();
'''


def exercise(worker):
    controls = [('body', 'TextBox'), ('send', 'Button'), ('cancel', 'Button')]
    design = dict(format=1, id="form", name="Example", module="Example.ts", size=[400, 240],
                  children=[dict(id=i, type=t, name=i, bounds=[10, 10, 50, 22], anchors=["top"],
                                 tabIndex=0, properties={}) for i, t in controls],
                  bindings=[dict(id="evt", source="send", event="click", handler="send_click")])
    project = dict(format=1, runtimeApi=1, id="38f94c4c-c22e-4140-834b-622d52845cac",
                   name="Example", version="1.0.0", type="graphical", entry="main.ts", dependencies={})
    db = {'project.json': json.dumps(project), DESIGN: json.dumps(design), FORM: SOURCE, 'main.ts': MAIN}

    def point(at):
        return len(db[FORM][:db[FORM].index(at)+len(at)].encode("utf-16-le"))//2

    def request(op, at='', path=FORM, **kw):
        data = dict(id=44, version=1, path=path, files=list(db.items()), op=op, offset=point(at), **kw)
        print(json.dumps(data), file=worker.stdin, flush=True)
        reply = json.loads(worker.stdout.readline())
        assert reply['id'] == 44 and reply['version'] == 1
        return reply

    assert not request('check')['items']
    # The inspector uses the compiler's actual slot type for this form.
    db[FORM] = SOURCE.replace("  send_click(", """  private hidden() {}
  other() {}
  wrong(event: number) {}
  send_click(""", 1)
    methods = {m['name']: m for m in request('handlers', kind='Button')['methods']}
    assert set(methods) == {'send_click', 'other', 'wrong'}
    assert methods['send_click']['events'] == methods['other']['events'] == ['click']
    assert methods['send_click']['offset'] == db[FORM].index('send_click')
    assert not methods['wrong']['events']
    choices = request('handlers', kind='TextBox')['methods']
    assert not next(m for m in choices if m['name'] == 'send_click')['events']
    db[FORM] = SOURCE
    db['helper.generated.ts'] = 'export const x:number = "no";'
    db['helper.ts'] = 'export const other:number = 3;'
    error, = request('check')['items']
    assert (error['path'], error['offset'], error['length']) == ('helper.generated.ts', 13, 1)
    assert error['label'].startswith('helper.generated.ts:1:14 TS2322')
    db[FORM] = SOURCE + 'import {x} from "../helper.generated.js";'
    target, = request('definition', 'import {x')['items']
    assert (target['path'], target['offset']) == ('helper.generated.ts', 13)
    db[FORM] = SOURCE
    del db['helper.generated.ts'], db['helper.ts']
    members = request('members')['items']
    assert [m['label'] for m in members] == ['send_click', 'helper']
    assert request('members', path='main.ts')['items'][0]['label'] == 'standalone'
    assert 'text' in [item['label'] for item in request('complete', 'event.form.body.')['items']]
    hint = request('signature', 'helper(')['items'][0]
    assert hint['label'] == 'helper(n: number): string' and 'Argument 1' in hint['detail']

    def choices(expr):
        db[FORM] = SOURCE.replace('const unrelated', expr + '\n    const unrelated')
        return {item['label']: item for item in request('complete', expr)['items']}

    event = choices('event.')
    assert event['form']['kind'] == 'property' and 'Example' in event['form']['detail']
    assert event['source']['detail'] == 'Canvas'
    assert choices('event.form.')['body']['detail'] == 'TextBox'
    body = choices('event.form.body?.')
    assert body['text']['detail'] == 'string' and body['onChange']['kind'] == 'event'
    assert body['focus']['kind'] == 'method'
    bools = choices('let active:boolean = ')
    assert set(list(bools)[:2]) == {"true", "false"}
    assert bools['true']['recommended'] and bools['false']['recommended']
    assert set(list(choices('let pet:"cat"|"dog" = '))[:2]) == {'"cat"', '"dog"'}
    assert set(list(choices('enum Day{Mon,Tue}; let day:Day = '))[:2]) == {'Day.Mon', 'Day.Tue'}
    db[FORM] = SOURCE
    assert request('definition', '= hel')['items'][0]['offset'] == members[1]['offset']
    db[FORM] = SOURCE.replace('helper(5)', '42')
    error, = request('check')['items']
    assert error['path'] == FORM and error['offset'] == point('🐻"; ') and 'TS2322' in error['label']
    db[FORM] = SOURCE.replace(SOURCE.splitlines()[2], '  send_click(event:string): void {')
    error = request('check')['items'][0]
    assert error['path'] == FORM and error['offset'] == members[0]['offset']
    db[FORM] = SOURCE
    assert 'error' in request('rename', form=DESIGN, control='send', name='cancel', handlers=True)
    edits = request('rename', form=DESIGN, control='body', name='output', handlers=False)
    assert {change['path'] for change in edits['replacements']} == {FORM, 'main.ts'}
    for handlers in [False, True]:
        changes = request('rename', form=DESIGN, control='send', name='go', handlers=handlers)
        assert changes['bindings'] == ([dict(id='evt', handler='go_click')] if handlers else [])
        encoded = SOURCE.encode('utf-16-le')
        for edit in changes['replacements']:
            assert edit['path'] == FORM
            start, length = edit['start']*2, edit['length']*2
            encoded = encoded[:start] + edit['text'].encode('utf-16-le') + encoded[start+length:]
        db[FORM] = encoded.decode('utf-16-le')
        # A renamed property must preserve the local binding, even if the
        # requested property name is already a local variable.
        expected = SOURCE.replace('this.send', 'this.go').replace('{send,', '{go: send,')
        if handlers:
            expected = expected.replace('send_click(', 'go_click(').replace(
                ', send_click}', ', go_click: send_click}')
        assert db[FORM] == expected
        design['children'][1]['name'] = 'go'
        design['bindings'][0]['handler'] = 'go_click' if handlers else 'send_click'
        db[DESIGN] = json.dumps(design)
        assert not request('check')['items']
        design['children'][1]['name'] = 'send'
        design['bindings'][0]['handler'] = 'send_click'
        db[DESIGN] = json.dumps(design)
        db[FORM] = SOURCE


if __name__ == '__main__':
    qjs, share = sys.argv[1:]
    test = Path(__file__).parent / 'fixtures/studio-editor.mjs'
    subprocess.run([qjs, '-m', test, Path(share).resolve()], check=True, timeout=30)
    subprocess.run([qjs, '-m', test.with_name('completion.mjs'), Path(share).resolve()],
                   check=True, timeout=30)
    with subprocess.Popen([qjs, '-m', Path(share) / 'typescript/studio.mjs'],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as process:
        exercise(process)
        process.stdin.close()
        assert process.wait(timeout=10) == 0
