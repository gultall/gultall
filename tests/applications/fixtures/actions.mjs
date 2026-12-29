// Exercise the shared UI through the same window listener as the guest.
let receive,clipboard="",timer,redraws=0,saves=0;
globalThis.Application={peer:()=>1,dispose(){},timer(id,ms,f){timer=f;},exit(){}};
globalThis.NativeWindow={
    open(...args){receive=args[5];return 1;},focus(){},invalidate(){redraws++;},close(){},
    clipboard(value){if (value===undefined) return clipboard;clipboard=value;},
};
function check(value){if (!value) throw Error("action assertion failed");}
const {Form,Action,TextBox,MenuBar,ToolBar,PopupMenu,editingActions,SystemIcons}=
    await import(scriptArgs[1]+"/ui.js");
const form=new Form("Actions",400,300);
form.nativeMenu=false;
const save=new Action({text:"Save",icon:SystemIcons.save,shortcut:{label:"Ctrl+S",code:31,ctrl:true},
                       execute(){saves++;}});
const edit=editingActions(form);
const menu=new MenuBar(1,0,0,400,24,[{text:"File",items:[save]},
    {text:"Edit",items:Object.values(edit)}]);
const toolbar=new ToolBar(2,0,24,400,33,[save,edit.copy,edit.paste]);
const popup=new PopupMenu(3,[save]);
const a=new TextBox(4,10,100,200,30),b=new TextBox(5,10,140,200,30);
toolbar.contextMenu=a.contextMenu=popup;
form.controls=[menu,toolbar,popup,a,b];
form.onKeyDown=e=>menu.shortcuts(form,e);
form.show();
const event=(type,props)=>receive(1,{type,width:400,height:300,focused:true,...props});
const key=(code,ctrl=false,shift=false,repeat=false)=>event("keyDown",{code,ctrl,shift,repeat});
function click(x,y,code=272) {
    event("pointerDown",{x,y,code});
    event("pointerUp",{x,y,code});
}
const icons=[],labels=[];
function paint() {
    icons.length=labels.length=0;
    event("paint",{draw(op,rgb,x,y,w,h,cx,cy,cw,ch,text){
        if (op===7) icons.push([w,h]);
        if (op===5) labels.push(text);
        return op===6?text.length*7:0;
    }});
}
paint();
check(icons[0][0]===6 && icons[0][1]===1);
event("pointerMove",{x:18,y:40});
timer();
paint();
check(labels.includes("Save (Ctrl+S)"));
click(18,40);
check(saves===1);
click(16,10);
paint();
click(50,36);
check(saves===2);
click(18,40,273);
paint();
click(60,55);
check(saves===3);
key(31,true);
key(31,true,false,true);
check(saves===4);
key(68);
key(28);
check(saves===5);
const before=redraws;
save.update({text:"Save changes",enabled:false});
check(redraws===before+3);
key(31,true);
click(18,40);
key(68);
paint();
check(labels.includes("Save changes") && icons.filter(([id,v])=>id===6 && !v).length===2);
key(1);
a.focus();
key(68,false,true);
paint();
check(labels.includes("Save changes") && icons.filter(([id,v])=>id===6 && !v).length===2);
key(1);
check(saves===5);
a.text="app 🐝";
a.select(4,5);
click(48,40);
check(clipboard==="🐝" && form.activeControl===a);
b.focus();
key(47,true);
check(b.text==="🐝" && !edit.cut.enabled);
key(30,true);
b.readOnly=true;
check(!edit.cut.enabled && edit.copy.enabled && !edit.paste.enabled);
a.focus();
key(45,true);
check(a.text==="app " && b.text==="🐝");
form.close();
const closed=redraws;
save.enabled=true;
check(redraws===closed);
print("actions passed");
