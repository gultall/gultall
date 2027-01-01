import {Application, Button, Canvas, Form, ListBox, SystemIcons, TextBox} from "./ui.js";
import {Preferences} from "./services.js";
import {FolderDialog} from "./dialogs.js";
import {canonical, manifests} from "./project.js";
import {scan} from "./recovery.js";
import type {Shell} from "./contract.js";

declare const Rad:{
    home:string;
    directory(path:string,ensure:boolean):boolean;
    location(path:string):string;
};

// Keep a short per-user list of project locations, never executable actions
// or trust decisions. A moved project stays available for manual relocation.
function recents(value:unknown):string[] {
    if (!Array.isArray(value)) return [];
    return value.filter(p=>typeof p==="string" && p.startsWith("/") && !/[\0-\x1f]/.test(p)).slice(0,10);
}
export function remember(root:string):void {
    const location=Rad.location(root);
    const settings=Preferences.load({recentProjects:[] as string[]});
    const previous=recents(settings.recentProjects);
    if (previous[0]===location) return;
    settings.recentProjects=[location,...previous.filter(p=>p!==location)].slice(0,10);
    Preferences.save(settings);
}

// One live gesture per list. The monotonic timer belongs to the window,
// so closing the chooser cannot leave a pending click on its next instance.
export function doubleClick(form:Form,activate:()=>void) {
    let previous:{key:string}|undefined;
    return (key?:string)=>{
        if (key && previous?.key===key) {
            previous=undefined;
            activate();
        } else if (key) {
            const current=previous={key};
            Application.timer(form.peer,550,()=>{ if (previous===current) previous=undefined; });
        } else previous=undefined;
    };
}

export function choose(shell:Shell,create:boolean) {
    let page=create?0:1,root="",error="";
    const dialog=new Form("App Studio",480,338);
    dialog.nativeMenu=false;
    const background=new Canvas(1,0,0,480,338,3);
    background.tabStop=false;
    const name=new TextBox(2,112,178,350,30);
    name.accessibleName="Project name";
    name.text="Hello";
    name.select(0,5);
    const location=new TextBox(3,112,220,253,30);
    location.accessibleName="Location";
    location.text=Rad.home;
    const existing=new TextBox(4,18,159,347,30);
    existing.accessibleName="Project folder";
    existing.text=Rad.home;
    const recent=new ListBox(5,18,113,444,142);
    recent.accessibleName="Recent projects";
    try { recent.items=recents(Preferences.load({recentProjects:[]}).recentProjects); }
    catch { error="Could not read recent projects."; }
    if (recent.items.length) recent.selectedIndex=0;
    const browse=new Button(6,372,220,90,30,"Browse…");
    const accept=new Button(7,266,292,94,32,"Create");
    accept.primary=true;
    const cancel=new Button(8,368,292,94,32,"Cancel");
    const template=new Button(9,18,101,444,64,"Blank Application");
    template.accessibleName="Blank Application";
    const tabs=["New","Existing","Recent"].map((title,i)=>{
        const tab=new Button(10+i,18+102*i,54,100,33,title);
        tab.accessibleName=title;
        tab.onPaint=({graphics:g,focused})=>{
            g.fillRect(0,0,100,33,focused?0x4886bd:page===i?0x285482:0x29394e);
            g.text(15,22,title,0xffffff);
            if (page===i) g.fillRect(0,30,100,3,0x8dcfff);
        };
        tab.onClick=()=>select(i,true);
        return tab;
    });
    background.onPaint=({graphics:g,width,height})=>{
        g.fillRect(0,0,width,height,0x192433);
        g.fillRect(0,0,width,48,0x1f4166);
        g.icon(20,17,SystemIcons.form);
        g.text(44,32,"App Studio",0xffffff,22);
        g.text(323,30,"Project workspace",0xbddafb,15);
        g.fillRect(18,86,444,1,0x6084aa);
        g.fillRect(0,282,width,1,0x425770);
        if (page===0) {
            g.text(18,199,"Name",0xf1f5fa);
            g.text(18,241,"Location",0xf1f5fa);
        } else if (page===1) {
            g.icon(18,114,SystemIcons.folder);
            g.text(43,127,"Choose a project folder (.studio or project.json)",0xf1f5fa);
        } else if (!recent.items.length) g.text(18,128,"No recent projects yet.",0xd3e0ed);
        if (error) g.text(18,272,error,0xffb79d,14);
    };
    template.onPaint=({graphics:g,focused})=>{
        g.fillRect(0,0,444,64,focused?0xc2e7ff:0x669fd5);
        g.fillRect(2,2,440,60,0x224978);
        // A small blank form with a dotted design grid.
        g.fillRect(14,13,51,38,0x86bff0);
        g.fillRect(16,21,47,28,0x1b2b40);
        g.fillRect(56,15,6,4,0xf9fdff);
        for (let i=22;i<61;i+=7)
            for (let j=26;j<48;j+=7) g.fillRect(i,j,1,1,0x6997bc);
        g.text(80,27,"Blank Application",0xffffff,17);
        g.text(80,47,"One empty form and a TypeScript entry point",0xcbe0fa,14);
    };
    function select(index:number,focus:boolean) {
        page=index;
        name.visible=location.visible=template.visible=page===0;
        existing.visible=page===1;
        recent.visible=page===2 && !!recent.items.length;
        browse.visible=page!==2;
        browse.setBounds(372,page===0?220:159,90,30);
        accept.text=page===0?"Create":"Open";
        accept.enabled=page!==2 || !!recent.items.length;
        if (focus) {
            error="";
            tabs[page].focus();
            background.invalidate();
        }
    }
    function submit() {
        if (!accept.enabled) return;
        try {
            if (page===0) {
                if (!name.text.trim() || !canonical(name.text) || name.text.includes("/"))
                    throw Error("Enter a project name without path separators.");
                if (!location.text.trim() || !Rad.directory(location.text,false))
                    throw Error("Choose an existing parent folder.");
                root=location.text.replace(/\/+$/u,"")+"/"+name.text;
                if (Rad.directory(root,false)) throw Error("That folder already exists. Choose another name.");
            } else {
                root=page===1?existing.text:recent.items[recent.selectedIndex];
                if (!root || !Rad.directory(root,false))
                    throw Error("Project not found. Use Existing to locate its folder.");
                if (manifests(scan(root)).length!==1)
                    throw Error("Choose a folder with one .studio or project.json file.");
            }
            dialog.close("ok");
        } catch(e) { error=String(e); background.invalidate(); }
    }
    const selectTemplate=doubleClick(dialog,submit);
    template.onClick=()=>selectTemplate("blank");
    const selectRecent=doubleClick(dialog,submit);
    const pick=recent.onPointerDown!;
    recent.onPointerDown=e=>{
        if (e.code!==272 || e.y>=Math.floor(recent.height/(recent.fontSize+7))*(recent.fontSize+7)) return;
        pick(e);
        selectRecent(recent.items[recent.topIndex+Math.floor(e.y/(recent.fontSize+7))]);
    };
    browse.onClick=()=>{
        const box=page===0?location:existing;
        try {
            const folder=new FolderDialog().show(dialog,box.text);
            if (folder) { box.text=folder; error=""; }
        } catch(e) { error=String(e); }
        background.invalidate();
    };
    accept.onClick=submit;
    cancel.onClick=()=>dialog.close();
    dialog.onKeyDown=e=>{
        if (e.code===1) dialog.close();
        else if (e.ctrl && e.code===15 ||
                 (tabs.some(t=>dialog.activeControl===t) && [105,106].includes(e.code))) {
            select((page+(e.code===105 || e.shift?2:1))%3,true);
        } else if ((e.code===28 || e.code===96) &&
                   dialog.activeControl!==cancel && dialog.activeControl!==browse) {
            const tab=tabs.findIndex(t=>t===dialog.activeControl);
            if (tab>=0 && tab!==page) select(tab,true);
            else if (!e.repeat) submit();
        } else return false;
        return true;
    };
    // The default focus goes straight to the selected name or folder.
    dialog.controls=[background,name,location,existing,recent,browse,accept,cancel,...tabs,template];
    select(page,false);
    if (dialog.showModal(shell.owner)==="ok") shell.load(root,page===0);
}
