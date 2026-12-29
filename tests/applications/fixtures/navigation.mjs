// Drive real toolkit routing, drawing and modal dispatch with an in-memory
// native host. Run with the matching bootstrap qjs and SDK gultall directory.
function check(result,message) { if (!result) throw Error(message); }
let prefs={layout:{left:123},recentProjects:["/missing","/notes"]};
const timers=[],windows=[];
let scenario;
globalThis.Application={
    peer(form){return windows.push({form});},dispose(){},
    loadPreferences:()=>JSON.stringify({preferences:prefs}),
    savePreferences:(_,name,callback,json)=>{prefs=JSON.parse(json);},
    timer(id,delay,callback){timers.push(callback);},
    _wait(){scenario(windows.at(-1));return false;},
};
globalThis.NativeWindow={
    open(title,width,height,parent,controls,dispatch,tool,noMenu){
        const window=windows.at(-1);
        window.event=data=>dispatch(1,{width,height,shift:false,ctrl:false,...data});
        window.key=(code,ctrl=false,shift=false)=>window.event({type:"keyDown",code,ctrl,shift});
        window.click=(x,y,code=272)=>{
            window.event({type:"pointerDown",x,y,code});
            window.event({type:"pointerUp",x,y,code});
        };
        window.paint=()=>{
            const icons=[];
            window.event({type:"paint",draw(op,color,x,y,w){
                if (op===7) icons.push(w);
                return 10;
            }});
            return icons;
        };
        check(noMenu,"unexpected native menu");
        return windows.length;
    },
    close(){},invalidate(){},focus(){},updateDisplay(){},
};
globalThis.Rad={
    home:"/home",directory:path=>["/home","/notes"].includes(path),
    location:path=>path,record:root=>root==="/notes"?"{}":null,
};
const sdk=scriptArgs[1];
const {Form,SystemIcons}=await import(sdk+"/ui.js");
const {Preferences}=await import(sdk+"/services.js");
const {choose,remember}=await import(sdk+"/chooser.js");
const {navigation}=await import(sdk+"/navigation.js");
const {designer}=await import(sdk+"/designer.js");
Preferences.useDevelopment("af290757-300e-4f03-8bfb-ec1f1ee9cbb8",true);
const owner=new Form("App Studio",780,510);
owner.nativeMenu=false;
let loaded,opened;
const entries=[{path:"forms/A.form.json",name:"Greeting",form:true},
               {path:"main.ts",name:"main.ts",form:false}];
const shell={owner,load:(...args)=>loaded=args,open:(...args)=>opened=args,
    entries:()=>entries,selected:()=>entries[0].path,enabled:()=>true};
const {tools}=designer(()=>{throw Error("unexpected tool action");});
const nav=navigation(shell,tools);
owner.controls=nav.controls;
owner.onLayout=()=>nav.layout({x:0,y:81,width:104,height:380},{x:606,y:81,width:174,height:182});
owner.show();
scenario=w=>{w.paint();w.key(1);};
nav.startup();
check(!loaded && owner.visible,"cancel");
scenario=w=>{
    w.paint();
    check(w.form.activeControl.selectedText==="Hello","initial focus");
    w.key(28);
};
nav.startup();
check(loaded[0]==="/home/Hello" && loaded[1],"create");
loaded=undefined;
scenario=w=>{
    w.paint();
    w.key(15,true);
    w.key(15,true);
    w.key(28);
    check(w.form.visible && prefs.recentProjects.length===2,"missing recent");
    w.click(28,145);
    w.click(28,145);
};
choose(shell,true);
check(loaded[0]==="/notes" && !loaded[1],"double click recent");
remember("/notes");
check(prefs.layout.left===123 && prefs.recentProjects.join()==="/notes,/missing","preference merge");
loaded=undefined;
scenario=w=>{
    w.paint();
    check(w.form.activeControl.accessibleName==="Project folder","existing focus");
    w.form.activeControl.text="/notes";
    w.key(28);
};
choose(shell,false);
check(loaded[0]==="/notes" && !loaded[1],"existing");
scenario=w=>{
    w.paint();
    w.form.activeControl.text="../no";
    w.key(28);
    check(w.form.visible,"invalid name");
    w.form.activeControl.text="New App";
    w.click(120,134);
    w.click(120,134);
};
choose(shell,true);
check(loaded[0]==="/home/New App" && loaded[1],"template");
const main=windows[0];
nav.update();
const icons=main.paint();
for (const key of ["form","module","pointer","button","textBox"])
    check(icons.includes(SystemIcons[key]),key+" icon");
main.click(620,121);
timers.at(-1)();
main.click(620,121);
check(!opened,"expired double click");
main.click(620,121);
check(opened.join()==="forms/A.form.json,design","open form");
main.key(65);
check(opened.join()==="forms/A.form.json,code","F7");
main.key(65,false,true);
check(opened.join()==="forms/A.form.json,design","Shift+F7");
main.click(620,145);
main.click(620,145);
check(opened.join()==="main.ts,code","module");
main.click(620,121,273);
main.paint();
main.key(108);
main.key(28);
check(opened.join()==="forms/A.form.json,code","menu targets right-clicked row");
print("navigation passed");
