import {Button,Form,ListBox,TextBox} from "./ui.js";
import {defaultPath} from "./session.js";
import type {Navigation,Shell} from "./contract.js";
import type {Canvas} from "./ui.js";

export function navigation(shell:Shell,tools:Canvas[]):Navigation {
    const project=new ListBox(200,0,0,1,1);
    project.onChange=()=>{
        const entry=shell.entries()[project.selectedIndex];
        if (entry) shell.open(entry.path);
    };
    const buttons=(["addForm","addUnit","remove"] as const).map((action,i)=>{
        const b=new Button(201+i,0,0,1,1,["+ Form","+ Unit","Remove"][i]);
        b.onClick=()=>shell.execute(action);
        return b;
    });
    function choose(create:boolean) {
        const path=new TextBox(1,12,12,376,30);
        path.text=defaultPath();
        const confirm=new Button(2,12,60,108,30,create?"New":"Open");
        const dialog=new Form("Project folder",400,104,[path,confirm]);
        dialog.nativeMenu=false;
        confirm.onClick=()=>dialog.close("ok");
        if (dialog.showModal(shell.owner)==="ok") shell.load(path.text,create);
    }
    return {controls:[...tools,project,...buttons],choose,startup:()=>choose(true),
        layout(t,p) {
            tools.forEach((c,i)=>{
                c.visible=t.width>0 && t.height>38*i;
                c.setBounds(t.x+4,t.y+4+i*38,Math.max(0,t.width-8),32);
            });
            const half=Math.max(0,Math.floor(p.width/2)-4);
            const h=Math.max(0,p.height-64);
            project.setBounds(p.x+2,p.y,Math.max(0,p.width-4),h);
            buttons.forEach((b,i)=>{
                b.visible=p.width>0 && p.height>=64;
                b.setBounds(p.x+2+(i===1?half+4:0),p.y+h+(i===2?32:0),i===2?p.width:half,30);
            });
        },
        update() {
            const entries=shell.entries();
            project.items=entries.map(e=>e.name);
            project.selectedIndex=entries.findIndex(e=>e.path===shell.selected());
            buttons.forEach((b,i)=>b.enabled=shell.enabled(i===2?"remove":"addForm"));
        },
    };
}
