import { Application, Form, MessageBox, Canvas } from "gultall/ui";
function check(ok, step) { if (!ok) throw Error(step); }

class Document extends Form {
    paints = 0;
    hits = 0;
    constructor(title, id = 1) {
        const surface = new Canvas(id, 4, 4, 180, 60);
        super(title, 208, 112, [surface]);
        this.surface = surface;
        surface.onPaint = this.paint;
        surface.onKeyDown = this.key;
        surface.onKeyUp = e => { if (e.code === 30) this.released = true; };
    }
    paint(e) {
        check(this === e.form && e.source === this.surface, "paint receiver");
        e.graphics.fillRect(0, 0, 180, 60, this.hits ? 0x119966 : 0x225599);
        ++this.paints;
    }
    key(e) {
        check(this === e.form && e.source === this.surface, "key receiver");
        if (e.code === 30) {
            ++this.hits;
            // The guest receives key-up during this handler. Even if a
            // presentation reply delivered it, defer dispatch until pumping.
            const deadline = Date.now() + 600;
            do {
                this.surface.invalidate();
                Application.updateDisplay();
            } while (Date.now() < deadline);
            check(!this.released, "paint dispatched input");
            Application.processEvents();
            check(this.released, "pump did not deliver pending release");
        }
    }
}

const a = new Document("A"), b = new Document("B"), find = new Document("Find");
new Application().run(a);
b.show();
find.show();
b.onClosing = e => { e.cancel = true; };
check(!Application.exit(27) && a.visible && b.visible && find.visible, "exit veto");
b.onClosing = undefined;

let timer = false;
globalThis.Application.timer(a.peer, 0, () => timer = true);
Application.updateDisplay();
check(a.paints && b.paints && find.paints && !timer, "paint only");
Application.processEvents();
check(timer, "timer");

let resumes = 0, resume;
function busy() { ++resumes; return new Promise(resolve => resume = resolve); }
const invoke = () => a.dispatch(a.surface, {type:"click"}, busy);
invoke();
invoke();
check(resumes === 1, "same event reentry");
resume();
Application.processEvents();
invoke();
check(resumes === 2, "handler restored");
resume();

await a.dispatch(a.surface, {type:"reject"}, async () => { throw Error("test"); })
    .catch(error => check(error.message === "test", "unexpected rejection"));
let retry = false;
a.dispatch(a.surface, {type:"reject"}, () => retry = true);
check(retry, "rejection left handler blocked");

const modal = new Form("Options", 264, 136);
globalThis.Application.timer(a.peer, 0, () => {
    const result = MessageBox.show(modal,"Delete the file?",{
        icon:"warning", buttons:"discardCancel", defaultChoice:"discard"
    });
    check(result === "cancel", "destructive default");
});
check(modal.showModal(find) === "cancel", "modal escape");
check(a.hits === 1 && !b.hits && !find.hits && a.paints >= 2, "unrelated input");
const pending = MessageBox.showAsync(find, "Close?", {buttons:"yesNo", defaultChoice:"no"});
check(await pending === "no", "asynchronous default");
const child = new Form("Child");
const nested = new Form("Nested");
const outer = child.showModalAsync(find);
const inner = nested.showModalAsync(child);
globalThis.Application.timer(a.peer, 0, () => find.close());
check(await outer === "cancel" && await inner === "cancel" && !find.visible, "owner teardown");
a.close();
check(!a.close() && b.visible, "one remaining document");
// A failed modal turn must return the owner to service, even if the
// dialog would veto an ordinary close.
const interrupted = new Form("Interrupted", 208, 112);
interrupted.onClosing = e => { e.cancel = true; };
const timerError = Error("modal timer");
Application.timer(b.peer, 0, () => { throw timerError; });
let caught;
try { interrupted.showModal(b); } catch (e) { caught = e; }
check(caught === timerError && !interrupted.visible && b.visible, "modal unwind");

// Retire a failing middle window. Its owner survives and its child
// must be dismissed without another close attempt on the retired handle.
const bad = new Document("Bad");
const owned = new Document("Owned", 2);
const badResult = bad.showModalAsync(b);
const ownedResult = owned.showModalAsync(bad);
const paintError = Error("paint");
let stale = false;
Application.timer(owned.peer, 0, () => stale = true);
bad.surface.onPaint = () => { throw paintError; };
bad.surface.invalidate();
let retiredCalls = 0;
bad.onClosing = owned.onClosing = () => { ++retiredCalls; };
b.onClosing = () => {
    try { Application.processEvents(); } catch (e) { caught = e; }
};
check(!b.close() && b.visible && !retiredCalls, "closing callback on retired dialog");
b.onClosing = undefined;
check(caught === paintError && !bad.visible && !owned.visible && !bad.close(), "paint unwind");
check(await ownedResult === "cancel" && await badResult === "cancel", "failed modal results");
Application.processEvents();
check(!stale && b.visible, "stale timer");
bad.surface.onPaint = undefined;
const replacement = new Form("Replacement", 208, 112, [bad.surface, owned.surface]);
const replaced = replacement.showModalAsync(b);
check(replacement.close("ok") && await replaced === "ok", "owner and controls available");

globalThis.Application.timer(b.peer, 60000, () => { throw Error("stale callback"); });
print("forms passed");
b.close();
