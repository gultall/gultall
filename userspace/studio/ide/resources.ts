import {Button,Form,Image,Label,ListBox,MessageBox,OpenDialog,SystemIcons,TextBox,
        resourceName,type SystemIcon} from "./ui.js";
import type {Component,Design} from "./project.js";
import {assetPath,importAsset} from "./assets.js";
import type {Workspace,CodeEditor} from "./contract.js";
import {assetPreview,sources,visual} from "./stock.js";
import {json,type Session} from "./session.js";

interface Choice {key:string;text:string;icon?:SystemIcon}
export function chooseItem(owner:Form,title:string,entries:Choice[],current?:string) {
    const form=new Form(title,320,330);
    form.nativeMenu=false;
    const list=new ListBox(1,10,10,300,266);
    list.items=entries.map(e=>e.text);
    list.accessibleName=title;
    list.onDrawRow=({graphics:g,index,text})=>{
        const icon=entries[index].icon;
        if (icon!==undefined) g.icon(5,4,icon);
        g.text(26,16,text,0xf2f5f9);
    };
    list.selectedIndex=Math.max(0,entries.findIndex(e=>e.key===current));
    list.topIndex=Math.max(0,list.selectedIndex-9);
    const ok=new Button(2,120,288,90,30,"OK"),cancel=new Button(3,220,288,90,30,"Cancel");
    ok.primary=true;
    ok.onClick=()=>form.close("ok");
    cancel.onClick=()=>form.close();
    form.onKeyDown=e=>{
        if (e.code===1) form.close();
        else if (e.code===28 && form.activeControl===list) form.close("ok");
        else return false;
        return true;
    };
    form.controls=[list,ok,cancel];
    if (form.showModal(owner)==="ok") return entries[list.selectedIndex]?.key;
}

export function actionChoices(design:Design):Choice[] {
    return (design.components??[]).filter(c=>c.type==="Action").map(a=>({
        key:a.id,text:a.name+"  •  "+String(a.properties.text??""),
        icon:SystemIcons[a.properties.icon as keyof typeof SystemIcons],
    }));
}
export function chooseProperty(ws:Workspace,item:Component) {
    const clear={key:"",text:"(None)"},p=item.properties;
    if (item.type==="Button" && visual(item)) {
        const id=chooseItem(ws.owner,"Button action",[clear,...actionChoices(ws.design)],item.action);
        if (id===undefined || id===(item.action??"")) return;
        const index=ws.design.bindings.findIndex(b=>b.source===item.id && b.event==="click");
        if (id && index>=0) {
            if (MessageBox.show(ws.owner,"Replace this Click binding with the Action? The method stays in code.",
                               {buttons:"yesNo",icon:"warning"})!=="yes") return;
            ws.design.bindings.splice(index,1);
        }
        if (id) item.action=id;
        else delete item.action;
    } else if (item.type==="Image") {
        const choices=[clear];
        for (const path of ws.files.keys()) if (path.startsWith("assets/"))
            choices.push({key:path,text:path.slice(7)});
        const key=chooseItem(ws.owner,"Picture • Project Resources",choices,String(p.resource??""));
        if (key===undefined) return;
        if (key && !assetPreview(ws.files,key)) throw Error("Unsupported image. Choose a bitmap up to 2048 × 2048.");
        p.resource=key;
    } else if (item.type==="Action") {
        const choices=Object.entries(SystemIcons).map(([key,icon])=>({key,text:key,icon}));
        const key=chooseItem(ws.owner,"System icon",[clear,...choices],String(p.icon??""));
        if (key===undefined) return;
        p.icon=key;
    } else return;
    ws.changed();
}

export function renameResources(files:Map<string,string>,before:string,after:string) {
    const data=files.get(before);
    if (data===undefined || files.has(after)) throw Error("Resource changed");
    files.delete(before);
    files.set(after,data);
    for (const [path,text] of files) {
        if (!/^(forms\/.+\.form|controls\/.+\.control)\.json$/.test(path)) continue;
        const design=JSON.parse(text) as Design;
        let changed=false;
        for (const item of sources(design)) {
            if ("type" in item && item.type==="Image" && item.properties.resource===before) {
                item.properties.resource=after;
                changed=true;
            }
        }
        if (changed) files.set(path,json(design));
    }
}

// Keep changes inside the regular session transaction. Save All publishes
// bytes, metadata and source together through the checked recovery protocol.
export function manageResources(ws:Workspace,session:Session,editor:CodeEditor,refresh:()=>void) {
    const form=new Form("Project Resources",530,330);
    form.nativeMenu=false;
    const list=new ListBox(1,10,10,245,216);
    list.accessibleName="Assets";
    const image=new Image(2,265,10,255,182);
    const summary=new Label(3,265,195,255,30);
    const name=new TextBox(4,10,235,245,30);
    name.accessibleName="Resource filename";
    const add=new Button(5,10,281,96,30,"Import…");
    const rename=new Button(6,116,281,96,30,"Rename");
    const remove=new Button(7,222,281,96,30,"Remove");
    const close=new Button(8,424,281,96,30,"Done");
    const paths=[...session.project.assets].sort();
    list.items=paths.map(path=>path.slice(7));
    list.selectedIndex=paths.length?0:-1;
    const path=()=>paths[list.selectedIndex];
    const hint=new Label(9,265,235,255,30);
    function select() {
        const current=path();
        rename.enabled=remove.enabled=name.enabled=!!current;
        name.text=current?.split("/").pop()??"";
        image.picture=current?assetPreview(ws.files,current):undefined;
        if (current) {
            const {group,key}=resourceName(current);
            hint.text="Resources."+group+"."+key;
            summary.text=image.picture?"Image preview":"No image preview";
        } else {
            summary.text="Import a file into assets/";
            hint.text="Save All to write resources";
        }
    }
    function publish(files:Map<string,string>) {
        session.resourceEdit(files,ws.path);
        refresh();
        ws.status("Resources changed • Save All to publish");
    }
    function checked(operation:()=>void) {
        try {operation();}
        catch (error) {MessageBox.show(form,String(error),{icon:"warning"});}
    }
    list.onChange=select;
    select();
    add.onClick=()=>checked(()=>{
        const file=new OpenDialog().show(form);
        if (!file) return;
        const files=new Map(ws.files),key=assetPath(files,file.split("/").pop()!);
        files.set(key,importAsset(file));
        publish(files);
        form.close();
    });
    rename.onClick=()=>checked(()=>{
        const old=path(),next=assetPath(ws.files,name.text,old);
        if (old===next) return;
        form.close();
        editor.renameAsset(old,next,files=>{
            renameResources(files,old,next);
            publish(files);
        });
    });
    remove.onClick=()=>checked(()=>{
        if (MessageBox.show(form,"Remove "+path()+"? Existing uses will report build errors.",
                           {buttons:"yesNo",icon:"warning"})!=="yes") return;
        const files=new Map(ws.files);
        files.delete(path());
        publish(files);
        form.close();
    });
    close.onClick=()=>form.close();
    form.onKeyDown=e=>{if (e.code!==1) return false;form.close();return true;};
    form.controls=[list,image,summary,hint,name,add,rename,remove,close];
    form.showModal(ws.owner);
}
