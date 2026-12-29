// qjs --app gallery.mjs. The optional --test mode uses the guest clipboard.
import * as ui from "gultall/ui";
const testing=scriptArgs.includes("--test");
function check(ok,label) { if (!ok) throw Error(label); }

const list=new ui.ListView(1,12,12,186,114);
const tree=new ui.TreeView(2,210,12,170,114);
const table=new ui.DataGrid(3,392,12,196,114);
const spin=new ui.SpinBox(4,12,138,90,30);
const slider=new ui.Slider(5,114,142,154,22);
const progress=new ui.ProgressBar(6,280,142,138,22);
const scroll=new ui.ScrollBar(7,430,142,158,22);
const date=new ui.DatePicker(8,12,180,162,32);
const time=new ui.TimePicker(9,186,180,124,32);
const color=new ui.ColorPicker(10,322,180,128,32);
const font=new ui.FontPicker(11,462,180,126,32);
const shape=new ui.Shape(12,12,228,54,42);
const image=new ui.Image(13,80,228,40,40);
const preview=new ui.Label(14,138,228,450,42,"System font preview");
const status=new ui.Label(15,12,278,576,32,"Select a cell to type. Use Delete to clear.");
const form=new ui.Form("Controls gallery",600,392,
    [list,tree,table,spin,slider,progress,scroll,date,time,color,font,shape,image,preview,status]);
const report=text=>{ status.text=text; status.invalidate(); };
const images=new ui.ImageList();
for (const rgb of [0x70baff,0xf98272,0xfbc243]) {
    const data=new Uint8Array(16*16*4);
    for (let i=0;i<data.length;i+=4)
        data.set([rgb>>16,rgb>>8,rgb,255],i);
    images.add({width:16,height:16,pixels:data.buffer});
}
image.picture=images.get(0);
for (const invalid of [{width:1,height:1,pixels:new ArrayBuffer(3)},
                       {width:0,height:2,pixels:new ArrayBuffer(0)}]) {
    let rejected=0;
    try { image.picture=invalid; } catch (error) { if (error instanceof RangeError) rejected++; }
    try { images.add(invalid); } catch (error) { if (error instanceof RangeError) rejected++; }
    check(rejected===2 && images.count===3 && image.picture.width===16,"malformed bitmap");
}
list.columns=2;
list.items=["Blue\tMorning","Red\tSunset","Gold\tNoon"];
list.images=images;
list.onChange=()=>{ image.picture=images.get(list.selectedIndex); };
tree.nodes=[{text:"Places",expanded:true,children:[{text:"Harbor"},{text:"Park"}]},
            {text:"People",children:[{text:"Alice"},{text:"Bob"}]}];
tree.onChange=()=>report(tree.selectedNode.text);
table.items=["Alice\t21","Bob\t19","Carol\t22","Dave\t24"];
spin.value=slider.value=scroll.value=50;
spin.onChange=slider.onChange=scroll.onChange=({source})=>{
    for (const item of [spin,slider,scroll]) { item.value=source.value; item.invalidate(); }
    report("Level "+source.value);
};
date.value="2024-02-29";
time.value="14:05:03";
date.onChange=time.onChange=()=>report(date.value+"  "+time.value);
shape.kind="ellipse";
shape.color=color.color;
color.onChange=()=>{ shape.color=color.color; shape.invalidate(); };
font.onChange=()=>{ preview.fontSize=font.size; preview.invalidate(); };

const dialogs=[new ui.OpenDialog(),new ui.SaveDialog(),new ui.FolderDialog()];
const cancelled=new Set();
function choose(index) {
    const dialog=dialogs[index];
    const result=dialog.show(form);
    if (result===null) cancelled.add(index);
    report(result??dialog.mode+" cancelled");
}
const transfer=()=>{
    const text="Studio  —  café\n"+date.value;
    ui.Clipboard.writeText(text);
    check(ui.Clipboard.readText()===text,"clipboard round trip");
    report("Copied and verified UTF-8 text");
};
const timer=new ui.Timer(),stopped=new ui.Timer();
let ticks=0;
timer.interval=250;
timer.onTick=()=>{
    ticks++;
    progress.value=(progress.value+5)%105;
    progress.invalidate();
};
stopped.interval=1;
stopped.onTick=()=>{ throw Error("disposed timer fired"); };
function finish() {
    if (testing) {
        check(ticks>0 && cancelled.size===3,"timer and dialog cancellation");
        check(color.selectedIndex===9 && font.selectedIndex===11,"dropdown navigation");
        transfer();
        print("gallery passed");
    }
    timer.dispose();
    form.close();
}
["Open","Save","Folder","Copy text","Close"].forEach((caption,i)=>{
    const button=new ui.Button(16+i,12+i*117,320,108,32,caption);
    button.onClick=i<3?()=>choose(i):i===3?transfer:finish;
    form.controls.push(button);
});
form.onKeyDown=e=>{
    if (e.repeat) return false;
    if (e.code>=63 && e.code<=65) choose(e.code-63);
    else if (e.code===66) finish();
    else if (e.code===67) color.focus();
    else if (e.code===68) font.focus();
    else return false;
    return true;
};
form.show();
timer.start(form);
stopped.start(form);
stopped.dispose();
