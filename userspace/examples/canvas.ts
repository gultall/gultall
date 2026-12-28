import { Form, Button } from "gultall/ui";
import { Canvas, Graphics } from "gultall/graphics";

const panel = new Canvas(35,8,8,304,104,3);
const done = new Button(12,230,128,82,30,"Done",12);
const form = new Form("Canvas",320,192,[panel,done]);
let previous:Graphics | undefined;
let dragged = false;

function stale(g:Graphics) {
    try { g.fillRect(0,0,20,20,0); }
    catch (e) { if (e instanceof ReferenceError) return; throw e; }
    throw Error("stale paint accepted");
}

panel.onPaint = ({graphics:g,width,height,focused}) => {
    if (previous) stale(previous);
    previous = g.clip(0,0,24,24);
    g.fillRect(-20,-20,width+40,height+40,0x102030);
    const patch = g.clip(6,6,30,22).clip(10,10,40,40);
    patch.fillRect(-1,-1,width,height,0x47af92);
    patch.line(-40,18,100,18,0xffad22);
    g.image(40,10,2,1,new Uint8Array([255,0,0,255,0,255,0,0]).buffer);
    g.text(10,54,"Canvas",0xffffff);
    g.fillRect(width-16,height-16,16,16,dragged ? 0x2255ee : 0xee5522);
    if (focused) g.line(0,0,width-1,0,0xffffff);
};
panel.onPointerDown = () => panel.capturePointer();
panel.onPointerUp = e => {
    panel.capturePointer(false);
    dragged = e.y >= e.height;
    panel.invalidate();
};
done.onClick = () => {
    form.close();
    if (previous) stale(previous);
    try { panel.invalidate(); }
    catch (e) { if (e instanceof ReferenceError) return; throw e; }
    throw Error("detached canvas accepted");
};
form.show();
