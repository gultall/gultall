globalThis.Application = {};
const {eventHandler} = await import(scriptArgs[1]+"/gultall/handler.js");
const {scan} = await import(scriptArgs[1]+"/gultall/syntax.js");

function check(condition) {
    if (!condition) throw Error("editor regression");
}
const code=`// export default class Example extends ExampleForm {
export default class Example extends ExampleForm {
    // send_click() {}
    readonly help = "send_click() {}";
}
function helper() {}
`;
const path="forms/Example.ts";
const send={id:"s",name:"send",type:"Button"}, cancel={id:"c",name:"cancel",type:"Button"};
let edits=0,changes=0,location;
const ws={
    path:"forms/Example.form.json",files:new Map([[path,code]]),
    design:{name:"Example",module:"Example.ts",children:[send,cancel],bindings:[]},
    id(){return "binding"+edits;},
    changed(){changes++;},
    status(message){throw Error(message);},
    edit(file,offset){check(file===path);edits++;location=offset;}
};
eventHandler(ws,send,"click",false);
check(edits===0 && changes===0 && ws.files.get(path)===code);
for (const source of [send,cancel]) {
    eventHandler(ws,source,"click",true);
    const original=ws.files.get(path), start=location;
    check(original.slice(0,start).includes(source.name+"_click(event:"));
    eventHandler(ws,source,"click",true);
    eventHandler(ws,source,"click",false);
    check(location===start && ws.files.get(path)===original);
}
check(changes===2 && edits===6 && ws.design.bindings.length===2);
const partial='const value: number = 5; /*🐻\nunclosed';
const result=scan(partial);
check(result.masked.length===partial.length && result.spans.length===4);
check(!result.masked.includes("unclosed") && scan(partial+"*/ helper").masked.endsWith("helper"));

// The host returns integer cells. Exercise the same geometry at two sizes
// with a tab, a non-BMP scalar, a scrolled tail and an off-screen error.
const {SourceEditor,scalar}=await import(scriptArgs[1]+"/gultall/syntax.js");
const {Graphics}=await import(scriptArgs[1]+"/gultall/ui.js");
const {Output}=await import(scriptArgs[1]+"/gultall/output.js");
const editor=new SourceEditor(1,0,0,150,80);
const input="\n".repeat(12)+"\t🐝iw"+"w".repeat(30);
editor.text=input;
check(scalar("A\r\n🐝iw",5)===3);
for (const cell of [8,10]) {
    const draws=[];
    const graphics=new Graphics((...args)=>{draws.push(args);return args[0]===9?cell:0;},0,0,150,80);
    const paint=()=>editor.onPaint({graphics,width:150,height:80,focused:true});
    editor.select(14,16);
    editor.marks=[{start:14,end:16,label:"TS2322"}];
    paint();
    const {x,y,height}=editor.caretRect();
    check(x===16+2*cell+7*cell && y>=0 && y+height<80);
    check(editor.hintAt(x-cell,y)==="TS2322");
    check(draws.some(d=>d[0]===8 && d[10]==="13"));
    check(draws.some(d=>d[0]===0 && d[1]===0x22549b && d[4]===2*cell));
    check(draws.some(d=>d[0]===1 && d[1]===0xff6675 && d[2]===x-2*cell));
    let clicked;
    editor.toggleBreakpoint=line=>{clicked=line;};
    editor.onPointerDown({code:272,x:15,y});
    check(clicked===12 && editor.selectionCaret===16);
    editor.onPointerDown({code:272,x:x-cell,y});
    check(editor.selectionCaret===15);
    editor.select(46,46);
    paint();
    const tail=editor.caretRect();
    check(editor.leftOffset>0 && tail.x<150);
    editor.onPointerDown({code:272,x:tail.x-2*cell,y:tail.y});
    check(editor.selectionCaret===44);
    editor.select(0,0);
    paint();
}
// A partial row below the painted gutter must not toggle an off-screen line.
const short=new SourceEditor(3,0,0,500,59);
short.text="first\nsecond\nthird";
let hit;
short.toggleBreakpoint=line=>{hit=line;};
short.onPointerDown({code:272,x:6,y:54});
check(hit===undefined);
short.onPointerDown({code:272,x:6,y:28});
check(hit===1);
const output=new Output(2,0,0,180,80);
output.invalidate=()=>{};
let jumped;
output.jump=item=>jumped=item.path;
output.record("file.ts:22:4: log only");
output.report([{path:"one.ts",label:"Error"},{path:"two.ts",label:"Warning",warning:true}],3);
output.onKeyDown({code:108});
output.onKeyDown({code:28});
check(jumped==="two.ts" && output.accessibleName==="Warning");
output.onPointerDown({code:272,y:2});
check(jumped==="one.ts" && !output.stale(3) && output.stale(4));
jumped=undefined;
output.onPointerDown({code:272,y:48});
check(!jumped && !output.items.some(i=>i.path==="file.ts"));

const {codeEditor}=await import(scriptArgs[1]+"/gultall/code.js");
const text="A\r\n🐝iw\r\nxyz";
const view=codeEditor(()=>({path:"main.ts",files:new Map([["main.ts",text]])}));
view.open("main.ts",9,3);
view.diagnostics([{path:"main.ts",offset:9,length:3,label:"second"},
                  {path:"main.ts",offset:5,length:2,label:"first"},
                  {path:"main.ts",offset:6,length:4,label:"overlapping"}]);
const source=view.controls.find(c=>c.id===300);
check(source.selectedText==="xyz" && source.marks[0].start===6 && source.marks[0].end===9);
check(source.marks[1].start===3 && source.marks[1].end===5);
check(source.marks[2].start===4 && source.marks[2].end===7);
view.diagnostics([]);
check(!source.marks.length);
