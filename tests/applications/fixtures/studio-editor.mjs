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
