// Exercise the real inspector callbacks, Designer, Session and package compiler.
// Only the OS, window peer and asynchronous handler query are stand-ins.
const sdk=scriptArgs[1],root="/home/user/Controls";
const disk=new Map(),backup=new Map();
let next=0;
const check=(ok,message)=>{if (!ok) throw Error(message);};
globalThis.Application={timer(){}};
globalThis.Rad={
    home:"/home/user", location:dir=>dir,directory:()=>true,
    record:(dir,key)=>(dir===root?disk:backup).get(key)??null,
    randomIdBytes:()=>new Uint8Array(16).fill(++next).buffer,
    create:(_,files)=>{for (const [path,text] of files) disk.set(path,text);},
    scan:(_,read)=>disk.forEach((text,path)=>read(path,text)),
    save(dir,path,before,after) {
        const store=dir===root?disk:backup;
        check((store.get(path)??null)===before,"conflicting save");
        if (after===null) store.delete(path);
        else store.set(path,after);
    },
};
const {newProject,Session,id,json}=await import(sdk+"/gultall/session.js");
const {designer}=await import(sdk+"/gultall/designer.js");
const {inspector}=await import(sdk+"/gultall/inspector.js");
const {properties}=await import(sdk+"/gultall/properties.js");
const {create}=await import(sdk+"/gultall/stock.js");
const {compile}=await import(sdk+"/rad/pipeline.mjs");
const {generate}=await import(sdk+"/rad/generate.mjs");
const {parseProject}=await import(sdk+"/rad/project.js");
const {Graphics,palette}=await import(sdk+"/gultall/ui.js");
newProject(root);
let session=new Session(root),selected,jump,methods=[];
const path=session.forms[0],module="forms/Form1.ts";
const ws={
    id,path,root,owner:{peer:1},form:{},
    get projectName(){return session.project.manifest.name;},
    get design(){return session.project.designs.get(path);},
    get files(){return session.files;},
    changed(){this.files.set(path,json(this.design));session.changed(path);},
    inspect(item){selected=item?.id;panel.sync();},
    edit(file,offset){jump={file,offset};},
    status(){},
};
const shell={checked:()=>true,workspace:()=>ws,owner:ws.owner,attempt:fn=>fn(),status(){}};
const editor={inspectHandlers:(item,done)=>done(methods)};
const design=designer(()=>ws),{surface,tools}=design;
surface.invalidate=()=>{};
const panel=inspector(shell,design,editor);
const [objects,props,events,mode,grid,entry,picker,set,open]=panel.controls;
for (const c of panel.controls) c.attach({invalidate(){},focus(){}});
const align=()=>panel.layout({x:0,y:0,width:175,height:191});
const click=(i)=>{grid.onPointerDown({code:272,y:i*20+7});align();};
const point=(x,y,ctrl=false,shift=false)=>({x:x+12,y:y+36,code:272,ctrl,shift});
const field=name=>properties(ws,design,editor).find(f=>f.name===name);
function setValue(name,value) {
    field(name).apply(value);
    ws.changed();
    panel.sync();
}
design.select();
align();
function checkTitle(title) {
    const output=new Map(),text=[];
    generate(session.project,palette,output);
    check(output.get("forms/Form1.generated.ts").includes("super("+JSON.stringify(title)+","),"generated caption");
    surface.onPaint({form:ws.form,width:444,height:300,graphics:new Graphics((op,...args)=>{
        if (op===5) text.push(args.at(-1));
        return 12;
    },0,0,444,300)});
    check(field("title").value===title && text.includes(title),"preview and inspector title");
}
checkTitle("Controls");
grid.onWheel({code:1});
click(2);
check(entry.selectedText==="Controls","title defaults to project name");
const caption='Notes "α"',before=ws.files.get(module);
entry.text=caption;
entry.onKeyDown({code:28});
checkTitle(caption);
check(session.undo(path) && !Object.hasOwn(ws.design,"title"),"undo title");
check(session.redo(path),"redo title");
session.save(path);
session=new Session(root);
design.select();
checkTitle(caption);
check(ws.design.name==="Form1" && ws.files.get(module)===before,"title leaves class and source alone");
for (const invalid of ["α".repeat(18)+"x","one\ntwo","\u202e"]) {
    const files=new Map(ws.files).set(path,json({...ws.design,title:invalid}));
    const parsed=parseProject(files,()=>[]);
    check(!parsed.ok && parsed.error.path===path && parsed.error.message.includes("title"),"invalid saved title");
    let rejected=false;
    try { field("title").apply(invalid); } catch { rejected=true; }
    check(rejected && !session.dirty && ws.design.title===caption,"invalid title changes nothing");
}
setValue("title","α".repeat(18));
setValue("title","");
check(!Object.hasOwn(ws.design,"title"),"clear restores default");
checkTitle("Controls");
session.save(path);
grid.onKeyDown({code:107}); // form Grid
align();
check(picker.visible && picker.items.includes("8"),"Grid options");
picker.selectedIndex=picker.items.indexOf("8");
set.onClick();
check(design.grid===8 && !session.dirty,"grid interval is a designer preference");
tools[1].onClick();
surface.onPointerDown(point(17,23));
surface.onPointerMove(point(122,55));
surface.onPointerUp(point(122,55));
const button=ws.design.children[0];
check(String(button.bounds)==="16,24,104,32","draw and snap a button");
click(2);
check(entry.visible && entry.selectedText===button.properties.text,"editable text row");
entry.text="Clear";
entry.onKeyDown({code:28});
check(button.properties.text==="Clear","live edit by Enter");
mode.onClick();
check(mode.text==="Group" && grid.hintAt(0,1).includes("accessibleName"),"alphabetical");
mode.onClick();
tools[0].onClick();
surface.onPointerDown(point(21,85,false,true));
surface.onPointerUp(point(21,85,false,true));
const input=ws.design.children[1];
check(input.bounds[0]===21 && input.bounds[1]===85,"Shift bypass");
surface.onPointerDown(point(32,35,true));
check(design.selection().length===2 && !field("name") && field("text").mixed,"mixed selection");
setValue("fontSize","18");
check([input,button].every(c=>c.properties.fontSize===18) && button.properties.text==="Clear" &&
      input.properties.text==="","edit common values only");
setValue("arrange","Left");
surface.onKeyDown({code:106});
check(button.bounds[0]===22 && input.bounds[0]===22,"align and nudge");
design.select(input);
setValue("tabIndex","0");
check(button.tabIndex===1 && input.tabIndex===0,"reorder without changing z-order");
setValue("anchors","top,left,right");
design.select();
setValue("width","440");
check(input.bounds[2]===240 && button.bounds[2]===104,"anchored form resize");
const container={...create(ws,"Panel"),bounds:[0,120,320,80],anchors:[],tabIndex:2};
ws.design.children.push(container);
design.select(input);
setValue("parent",container.name);
check(container.children[0]===input && input.bounds[0]===0,"reparent");
design.select(container);
check(!field("parent").choices.includes(container.name),"no circular nesting");
const timer=create(ws,"Timer");
ws.design.components=[timer];
design.select(timer);
check(field("enabled").value==="true","tray timer starts enabled");
setValue("enabled","false");
setValue("interval","250");
check(timer.properties.interval===250,"nonvisual inspector");
const unknown={...timer,type:"FutureComponent",properties:{extra:true}};
check(properties(ws,{selection:()=>[unknown]},editor).every(f=>!f.apply && !f.open),"unknown is inert");

design.select(button);
events.onClick();
align();
check(open.text==="+" && !ws.design.bindings.length,"explicit creation");
click(0);click(0);
const handler=button.name+"_click";
check(jump.file===module && ws.design.bindings[0].handler===handler,"double click creates handler");
const original=ws.files.get(module);
check(session.undo(path) && !ws.design.bindings.length && !ws.files.get(module).includes(handler),"paired undo");
check(session.redo(path) && ws.files.get(module)===original,"paired redo");
const code=original.replace("Form1Form {","Form1Form {\n    other() {}");
ws.files.set(module,code);
ws.changed();
methods=[{name:handler,events:["click"],offset:code.indexOf(handler)},
    {name:"other",events:["click"],offset:code.indexOf("other")},
    {name:"wrong",events:[],offset:0}];
design.select(ws.design.children[0]);
check(picker.items.includes("other") && !picker.items.includes("wrong"),"compatible methods");
const binding=ws.design.bindings[0].id;
picker.selectedIndex=picker.items.indexOf("other");
set.onClick();
check(ws.design.bindings[0].id===binding && ws.design.bindings[0].handler==="other","reassign stable ID");
grid.onKeyDown({code:28});
check(jump.offset===code.indexOf("other") && jump.file===module,"keyboard navigation");
mode.onClick();
objects.selectedIndex=objects.items.findIndex(s=>s.startsWith(timer.name));
objects.onChange();
align();
check(!open.visible && !grid.hintAt(0,2),"bound-only follows selection");
design.select(ws.design.children[0]);
methods=[];
panel.sync();
check(grid.hintAt(0,2).includes("Missing"),"flag missing handler");
picker.selectedIndex=0;
set.onClick();
check(!ws.design.bindings.length && ws.files.get(module)===code,"unbind preserves methods");
check(session.undo(path),"undo unbind");
session.save();
session=new Session(root);
check(ws.design.components[0].properties.enabled===false,"reopen disabled timer");
check(ws.design.bindings[0].handler==="other" && ws.design.children[0].properties.text==="Clear" &&
    ws.design.children[1].children[0].bounds[2]===240,"reopen binding and geometry");
await compile({encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer},ws.files,new Map());
// The parser restores records with null prototypes. Select a real, saved
// MenuBar, then open a shared Action from all three event entry points.
const linked=ws.design.children[0],action=create(ws,"Action"),bar=create(ws,"MenuBar");
linked.action=action.id;
ws.design.bindings=[];
bar.properties.items=[{text:"File",items:[action.id]}];
ws.design.components.push(action,bar);
ws.changed();
session.save();
session=new Session(root);
ws.commands=()=>{};
design.select(ws.design.components.at(-1));
props.onClick();
check(field("items").value==="1 item","summarize reopened menu groups");
design.select(ws.design.children[0]);
events.onClick();
mode.onClick(); // exit bound-only
align();
check(grid.hintAt(0,2).includes("Shared Action "+action.name),"linked action is identified");
click(0);click(0);
const shared=ws.design.bindings[0],generated=ws.files.get(module);
check(shared.source===action.id && shared.event==="execute" &&
      generated.includes("ExecuteEvent"),"linked Button creates Action.execute");
jump=undefined;
surface.onKeyDown({code:28});
check(jump?.file===module && ws.files.get(module)===generated,"designer opens shared handler");
const {codeEditor}=await import(sdk+"/gultall/code.js");
ws.selectedControl=()=>linked.id;
const view=codeEditor(()=>ws);
for (const c of view.controls) c.attach({invalidate(){},focus(){}});
view.open(module);
const [,eventList,bind]=view.controls;
check(eventList.items[0]===action.name+".execute → "+shared.handler,"code lists shared event");
jump=undefined;
bind.onClick();
check(jump?.file===module && ws.design.bindings.length===1 && ws.files.get(module)===generated,
      "editor reuses the shared binding");
panel.sync();
picker.selectedIndex=0;
set.onClick();
check(!ws.design.bindings.length && ws.files.get(module)===generated,"unbind shared event preserves source");
bind.onClick();
check(ws.design.bindings.length===1 && ws.design.bindings[0].source===action.id,"editor creates shared event");
await compile({encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer},ws.files,new Map());
// Drive the actual property dialogs with a synchronous window stand-in.
const ui=await import(sdk+"/gultall/ui.js");
const {applyRows}=await import(sdk+"/gultall/collection.js");
const modal=ui.Form.prototype.showModal;
let interact;
ui.Form.prototype.showModal=function() {
    this.dispatch=(source,event,handler)=>handler?.(event);
    for (const c of this.controls) c.attach({form:this,invalidate(){},focus(){}});
    return interact(this);
};
design.select();
setValue("fontSize","19");
setValue("background","#001234");
for (const [name,value] of [["background","#FFFFFG"],["foreground","constructor"],["fontSize","65"]]) {
    let rejected=false;
    const before=json(ws.design);
    try {field(name).apply(value);} catch {rejected=true;}
    check(rejected && before===json(ws.design),"reject "+name);
}
const sourceBefore=ws.files.get(module);
const make=(type,bounds)=>({...create(ws,type),bounds,tabIndex:0,anchors:[]});
const pages=make("TabControl",[0,0,300,190]);
pages.properties.items=["General","Advanced","About"];
pages.properties.selectedIndex=0;
const nestedPanel=make("Panel",[0,0,252,130]);
nestedPanel.properties.page=1;
nestedPanel.properties.foreground="focus";
const nestedButton=make("Button",[0,0,100,30]);
nestedPanel.children=[nestedButton];
pages.children=[nestedPanel];
ws.design.children.push(pages);
ws.changed();
design.select(nestedButton);
check(field("foreground").origin==="Inherited" && field("fontSize").value==="19","inherited settings");
setValue("foreground","#000000");
check(field("foreground").origin==="Local","explicit black");
setValue("foreground","");
check(!Object.hasOwn(nestedButton.properties,"foreground"),"sparse reset");
const unchanged=json(ws.design);
interact=dialog=>{
    const [,size]=dialog.controls;
    size.text="24";size.onChange();
    return "cancel";
};
field("fontSize").open();
check(unchanged===json(ws.design),"cancel font");
interact=dialog=>{
    const [family,size,bold]=dialog.controls;
    family.selectedIndex=1;family.onChange();
    size.text="23";size.onChange();
    bold.checked=true;bold.onChange();
    return "ok";
};
field("fontFamily").open();
check(nestedButton.properties.bold && nestedButton.properties.fontSize===23,"font transaction");
check(!Object.hasOwn(nestedButton.properties,"italic"),"unchanged style stays sparse");
const points=[];
surface.onPaint({form:ws.form,width:444,height:300,graphics:new Graphics((op,...args)=>{
    if (op===8) points.push(args.at(-1));
    return 10;
},0,0,444,300)});
check(points.includes(nestedButton.properties.text),"inspector reveals nested button on Advanced");
const snapshot=json(ws.design);
surface.onPointerDown(point(40,11));surface.onPointerUp(point(40,11));
check(json(ws.design)===snapshot,"browse without editing");
design.select(pages);
const earlier=make("TextBox",[0,0,42,22]);
earlier.properties.page=1;
nestedPanel.tabIndex=1;
pages.children.push(earlier);
const oldBinding={id:id(),source:nestedButton.id,event:"click",handler:"newClick"};
ws.design.bindings.push(oldBinding);
interact=dialog=>{
    const [list]=dialog.controls;
    list.selectedIndex=1;list.onChange();
    dialog.onKeyDown({code:103,ctrl:true});
    dialog.controls.find(b=>b.text==="Duplicate").onClick();
    return "ok";
};
field("items").open();
check(pages.properties.selectedIndex===2 && nestedPanel.properties.page===0,"startup and children follow pages");
const clone=pages.children[2].children[0];
check(pages.children[3].tabIndex<pages.children[2].tabIndex,"duplicate page preserves custom traversal");
check(clone.id!==nestedButton.id && clone.name!==nestedButton.name &&
    ws.design.bindings.some(b=>b.source===clone.id && b.id!==oldBinding.id && b.handler==="newClick"),"duplicate binding");
applyRows(ws,pages,[{original:2,text:"General"},{original:3,text:"About"}]);
check(!pages.children.length && !ws.design.bindings.some(b=>b.handler==="newClick"),"remove subtrees and bindings");
const implicit=make("ListView",[0,0,100,60]);
const reversed=[{original:1,text:"Second"},{original:0,text:"First"}];
applyRows(ws,implicit,reversed,reversed[0]);
check(String(implicit.properties.imageIndices)==="1,0","implicit image slots follow list rows");
const lv=make("ListView",[2,196,200,80]);
lv.properties={columns:2,items:["same","same",""],imageIndices:[4,5,6],selectedIndex:1};
ws.design.children.push(lv);
ws.changed();
design.select(lv);
interact=dialog=>{
    const [list,text,column]=dialog.controls;
    column.selectedIndex=1;column.onChange();
    Object.defineProperty(dialog,"activeControl",{value:text});
    const native=globalThis.NativeWindow;
    globalThis.NativeWindow={clipboard:()=>'α,\t"β"'};
    try {
        check(dialog.onKeyDown({type:"keyDown",ctrl:true,code:47}),"Ctrl+V into a cell");
    } finally {globalThis.NativeWindow=native;}
    dialog.controls.find(b=>b.text==="Up").onClick();
    return "ok";
};
field("items").open();
check(lv.properties.items[0]==='same\tα, "β"' && lv.properties.selectedIndex===0 &&
      String(lv.properties.imageIndices)==="5,4,6","move associated data and edit cells");
const beforeCancel=json(ws.design);
interact=dialog=>{
    dialog.controls.find(b=>b.text==="Remove").onClick();
    return "cancel";
};
field("items").open();
check(json(ws.design)===beforeCancel,"cancel collection");
const edited=json(ws.design);
check(session.undo(path) && session.redo(path) && json(ws.design)===edited,"one collection transaction");
session.save(path);
session=new Session(root);
check(json(ws.design)===edited && ws.files.get(module)===sourceBefore,"save and reopen without source edits");
for (const type of ["ListBox","ComboBox"]) {
    const control=make(type,[0,0,120,36]);
    ws.design.children.push(control);
    design.select(control);
    interact=dialog=>{
        const [list,text]=dialog.controls;
        dialog.onKeyDown({code:110});
        text.text='a,"b"';text.onChange();
        dialog.onKeyDown({code:103,ctrl:true});
        check(list.selectedIndex===1,"reorder via keyboard");
        return "ok";
    };
    field("items").open();
    check(control.properties.items[1]==='a,"b"' && control.properties.selectedIndex===0,type+" edit");
}
ui.Form.prototype.showModal=modal;
// These were valid project names before appearance settings existed.
for (const name of ["background","fontSize","bold"]) {
    const image=make("Image",[0,0,50,50]);
    image.name=name;
    ws.design.children.push(image);
}
ws.changed();
const typed=new Map(ws.files);
typed.set(module,typed.get(module).replace("Form1Form {",`Form1Form {
    changeAppearance() {
        this.appearance.fontFamily = "JetBrains Mono NL";
        this.${linked.name}.bold = false;
        this.${linked.name}.foreground = "focus";
        this.${linked.name}.fontSize = undefined;
        this.appearance.background = 0;
        this.background.visible = false;
    }
`));
check(typed.get(module)!==ws.files.get(module),"type-check runtime edits");
await compile({encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer},typed,new Map());
print("Inspector PASS");
