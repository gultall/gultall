import * as ui from "gultall/ui";

function check(condition, message) {
    if (!condition) throw Error(message);
}

for (const [name,meta] of Object.entries(ui.palette)) {
    if (meta.group==="Commands") {
        const action=new ui.Action({text:"",execute(){}});
        const c = name==="Action" ? action : name==="PopupMenu" ? new ui.PopupMenu(1,[]) :
            new ui[name](1,0,0,100,24,name==="StatusBar"?"":[]);
        check(c instanceof ui[name] && meta.nonvisual, name+" in command tray");
        continue;
    }
    const c = meta.nonvisual ? new ui[name]() : new ui[name](1,0,0,20,20);
    for (const [key,value] of Object.entries(meta.properties))
        check(JSON.stringify(c[key]) === JSON.stringify(value), name+"."+key);
}
const measure = (s,n) => n*s.length;
const grid = new ui.GridPanel(1,0,0,124,64);
grid.padding = 2;
grid.align = "client";
const flow = new ui.FlowPanel(2,0,0,60,60);
const note = new ui.Label(3,0,0,1,1,"abc");
note.anchors = ["right","bottom"];
note.autoSize = true;
const first = new ui.Button(4,0,0,25,20,"a");
first.margin = 2;
const second = new ui.Button(5,0,0,30,20,"b");
const cell = new ui.Panel(9,0,0,60,60);
cell.children = [note];
grid.children = [flow,cell];
flow.children = [first,second];
const arrange = (w,h) => ui.layout([grid],124,64,w,h,measure);
const original = JSON.stringify(arrange(124,64).map(p=>p.bounds));
check(second.bounds.y === 2 && second.bounds.x === 31, "flow");
check(note.bounds.width === 45, "auto size");
note.fontSize = 20;
arrange(120,64);
check(note.bounds.width === 60 && second.bounds.y === 26, "font and wrap");
note.fontSize = 15;
for (let i=0; i<20; i++) {
    const tiny = arrange(i,2);
    check(tiny.every(p=>p.clip.width>=0 && p.clip.height>=0), "tiny");
    arrange(400,300);
    check(JSON.stringify(arrange(124,64).map(p=>p.bounds)) === original, "drift");
}
const top = new ui.Panel(6,0,0,60,40);
top.align = "top";
top.maxHeight = 24;
const body = new ui.Panel(7,0,0,80,36);
body.align = "client";
const anchored = new ui.Button(8,4,4,30,20);
anchored.anchors = ["left","right","top","bottom"];
anchored.minWidth = 18;
body.children = [anchored];
ui.layout([body,top],80,60,120,80,measure);
check(body.bounds.y===24 && anchored.bounds.width===70 && anchored.bounds.height===40,"dock");
ui.layout([body,top],80,60,1,1,measure);
check(anchored.bounds.width===18 && anchored.bounds.height===0,"minimum");
let refused = false;
try { ui.layout([body,body],80,60,1,1,measure); } catch { refused = true; }
check(refused,"duplicate IDs");

for (const Panel of [ui.FlowPanel,ui.GridPanel]) {
    const p=new Panel(1,0,0,100,100);
    p.autoSize=true;
    p.children=[new ui.Button(2,0,0,60,20),new ui.Button(3,0,0,60,20)];
    const cells=ui.layout([p],300,200,300,200,measure).slice(1);
    check(cells.every(c=>c.clip.width===60 && c.clip.height===20),"panel preferred size");
    if (p instanceof ui.FlowPanel) {
        p.maxWidth=90;
        ui.layout([p],300,200,300,200,measure);
        check(p.bounds.height===40 && p.children[1].bounds.y===20,"wrapped preferred height");
    }
}
for (let flags=0;flags<16;flags++) {
    const c=new ui.Canvas(1,4,4,40,40,flags);
    for (const delta of [20,-20,0]) {
        ui.layout([c],100,100,100+delta,100+delta,measure);
        const {x,y,width,height}=c.bounds;
        check(x===(flags&4?Math.max(0,4+delta):4) && y===(flags&8?Math.max(0,4+delta):4) &&
              width===(flags&1?40+delta:40) && height===(flags&2?40+delta:40),"flags "+flags);
    }
}

// Deliver adjacent events without a paint between them. Use the real window
// and font for drawing, and the form listener to control queue ordering.
function checkRouting() {
    const pane=new ui.Panel(1,0,0,80,30);
    const button=new ui.Button(2,50,0,100,30);
    let clicks=0;
    button.onClick=()=>clicks++;
    pane.children=[button];
    const tabs=new ui.TabControl(3,150,0,140,80);
    tabs.tabIndex=-1;
    tabs.items=["a","b"];
    const hidden=new ui.Button(4,0,0,100,20);
    const shown=new ui.Button(5,0,0,100,20);
    shown.page=1;
    tabs.children=[hidden,shown];
    const radio=new ui.RadioButton(6,0,30,100,20);
    const clipped=new ui.RadioButton(11,310,30,100,20);
    const next=new ui.RadioButton(7,0,50,100,20);
    radio.checked=true;
    radio.visible=false;
    const text=new ui.TextBox(8,0,80,300,30);
    text.text="a".repeat(30);
    let retained,end,expired=false;
    pane.onPaint=e=>{ retained=e.graphics.clip(0,0,5,5); };
    const paint=button.onPaint;
    button.onPaint=e=>{
        paint(e);
        end=e.graphics.measureText(text.text,text.fontSize);
        try { retained.fillRect(0,0,1,1,0); }
        catch (error) { expired=error instanceof ReferenceError; }
    };
    const combo=new ui.ComboBox(9,0,115,100,25);
    const list=new ui.ListBox(10,0,140,100,120);
    combo.items=list.items=Array.from({length:25},(_,i)=>String(i));
    const probe=new ui.Form("Routing",300,284,[pane,tabs,radio,clipped,next,text,combo,list]);
    const send=(type,code,x=0,y=0)=>probe.listener(1,{type,code,x,y,width:300,height:260,
                                                        shift:false,ctrl:false,repeat:false});
    const click=(x,y)=>{ send("pointerDown",272,x,y); send("pointerUp",272,x,y); };
    probe.show();
    ui.Application.updateDisplay();
    check(expired,"paint borrowed by sibling");
    send("keyDown",106);
    send("keyDown",15);
    check(probe.activeControl===shown,"queued tab");
    send("pointerDown",272,60,10);
    send("pointerUp",272,105,10);
    for (const repaint of [false,true]) {
        send("pointerDown",272,60,10);
        pane.enabled=false;
        if (repaint) ui.Application.updateDisplay();
        send("pointerUp",272,60,10);
        check(clicks===0,"ineligible release");
        pane.enabled=true;
    }
    click(60,10);
    check(clicks===1,"capture recovery");
    click(10,55);
    radio.visible=true;
    check(!radio.checked && next.checked,"hidden radio");
    send("keyDown",105);
    check(probe.activeControl===radio && radio.checked && !clipped.checked,"clipped radio");
    check(end>0 && end<295,"test text width");
    click(5+end,95);
    check(text.selectionStart===30,"text prefix hit");
    click(10,125);
    send("wheel",-3,10,155);
    check(combo.topIndex===3 && list.topIndex===0,"combo wheel");
    combo.enabled=false;
    ui.Application.updateDisplay();
    check(!combo.popup(260),"disabled popup");
    probe.close();
}

const panel = new ui.GroupBox(11,8,6,404,260);
panel.text = "Preferences";
panel.anchors = ["left","right","top","bottom"];
const entry = new ui.TextBox(12,8,4,130,26);
entry.tabIndex = 1;
const memo = new ui.Memo(13,8,36,180,50);
const a = new ui.RadioButton(14,8,92,80,24,"Tea");
const b = new ui.RadioButton(15,92,92,80,24,"Coffee");
const other = new ui.RadioButton(16,8,120,90,24,"Large");
other.group = "size";
other.checked = true;
other.tabStop = false;
a.tabIndex = 2;
b.tabIndex = 3;
const list = new ui.ListBox(17,204,4,160,70);
list.tabIndex = 4;
list.items = Array.from({length:20},(_,i)=>"Item "+i);
const combo = new ui.ComboBox(18,204,84,130,26);
combo.items = ["Orange","Apple"];
combo.tabIndex = 5;
const tabs = new ui.TabControl(19,204,120,170,80);
tabs.tabIndex = 6;
tabs.items = ["One","Two"];
const flag = new ui.CheckBox(20,6,4,112,24,"Enabled");
flag.page = 1;
tabs.children = [flag];
const split = new ui.Splitter(21,8,160,170,42);
split.tabIndex = 7;
split.children = [new ui.Button(22,0,0,80,42,"Left"),new ui.Button(23,0,0,80,42,"Right")];
const done = new ui.Button(24,288,206,90,26,"Done");
done.tabIndex = 8;
done.anchors = ["right","bottom"];
const label = new ui.Label(25,8,208,30,20,"Font");
label.autoSize = true;
panel.children = [entry,a,b,memo,other,list,combo,tabs,split,done,label];
const form = new ui.Form("Palette",420,296,[panel]);
let changes = 0;
memo.onChange = function(e) {
    check(e.source===memo && this===form, "event");
    changes++;
};
done.onClick = () => {
    check(memo.text==="a\nc\nd" && changes===6 && memo.topLine===1, "memo "+memo.text+" "+changes);
    check(entry.text==="x", "entry "+entry.text);
    check(!a.checked && b.checked && other.checked, "radio");
    check(list.selectedIndex===19 && list.topIndex===16,"list "+list.selectedIndex+"/"+list.topIndex);
    check(combo.selectedIndex===1,"combo");
    check(tabs.selectedIndex===1 && flag.checked,"tabs");
    check(split.position===84,"splitter");
    check(panel.bounds.width===404 && done.bounds.x===296,"restore");
    checkRouting();
    print("palette passed");
    form.close();
};
form.show();
ui.Application.updateDisplay();
check(form.activeControl===memo,"initial tab order");
const small=label.bounds.width;
label.fontSize=28;
label.invalidate();
ui.Application.updateDisplay();
check(label.bounds.width>small,"native measurement");

// Exercise real native measurement, clipping and style changes on live peers.
const previous=label.bounds.width;
panel.fontFamily="JetBrains Mono NL";
panel.foreground="focus";
form.appearance.background=0x263346;
label.bold=label.italic=label.underline=label.strikethrough=true;
ui.Application.updateDisplay();
check(label.bounds.width!==previous && label.ink===ui.systemColors.focus &&
      label.fill===form.appearance.background,"inherited fixed cells and colors");
label.foreground=0;
panel.foreground="text";
check(label.ink===0,"explicit black");
label.foreground=undefined;
check(label.ink===ui.systemColors.text,"reset foreground");
panel.foreground=panel.fontFamily=form.appearance.background=undefined;
label.bold=label.italic=label.underline=label.strikethrough=undefined;
ui.Application.updateDisplay();
check(label.bounds.width===previous && !done.styled,"native appearance restored");
