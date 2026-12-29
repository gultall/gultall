import {Button, Canvas, Form} from "./ui.js";
import {scan} from "./recovery.js";
import type {Session} from "./session.js";
import type {Files} from "./history.js";

declare const Rad:{
    home:string;
    identity(path:string):string;
    location(path:string):string;
    directory(path:string,ensure:boolean):boolean;
    record(path:string,leaf:string):string|null;
    save(path:string,leaf:string,before:string|null,after:string|null):void;
};

type Decision="trust"|"restricted"|"cancel";
export function promptTrust(owner:Form,path:string):Decision {
    const dialog=new Form("Project Trust",512,184);
    dialog.nativeMenu=false;
    const copy=new Canvas(1,0,0,512,132);
    copy.tabStop=false;
    copy.onPaint=({graphics:g})=>{
        g.text(16,24,"Do you trust this project?",0xffffff,18);
        g.text(16,48,path,0xa3cfff,14);
        g.text(16,76,"Running an app or previewing its components can execute",0xedf3ff,15);
        g.text(16,96,"project code. Open Restricted to edit without executing it.",0xedf3ff,15);
    };
    const trust=new Button(2,14,137,146,32,"Trust Project");
    const restricted=new Button(3,171,137,179,32,"Open Restricted");
    const cancel=new Button(4,361,137,135,32,"Cancel");
    trust.onClick=()=>dialog.close("trust");
    restricted.onClick=()=>dialog.close("restricted");
    cancel.onClick=()=>dialog.close();
    dialog.controls=[copy,restricted,trust,cancel];
    dialog.onKeyDown=e=>{
        if (e.code!==1) return false;
        dialog.close();
        return true;
    };
    const result=dialog.showModal(owner);
    return result==="trust" || result==="restricted"?result:"cancel";
}

function equal(a:Files,b:Files) {
    return a.size===b.size && [...a].every(([path,text])=>b.get(path)===text);
}

// The key only locates the record. Compare the complete canonical location,
// native directory identity, manifest and exact saved inputs before reuse.
// No decision is read from project metadata, launch arguments or preferences.
export class Trust {
    private directory?:string;
    readonly location:string;
    private identity:string;
    private leaf:string;
    private before:string|null=null;
    private granted=false;
    get trusted() {return this.granted;}

    constructor(private session:Session) {
        this.location=Rad.location(session.root);
        this.identity=Rad.identity(session.root);
        let key=0;
        for (const c of this.location) key=(31*key+c.codePointAt(0)!)>>>0;
        this.leaf=key.toString(16)+".json";
        const home=Rad.location(Rad.home);
        if (home!==this.location && !home.startsWith(this.location+"/") && this.location!=="/") {
            const store=home+"/.app-studio-trust";
            if (store!==this.location) this.directory=store;
        }
        if (this.directory && Rad.directory(this.directory,false))
            this.before=Rad.record(this.directory,this.leaf);
        session.onSaved=()=>{
            if (this.granted) {
                try {this.check();this.persist(this.record());}
                catch {this.granted=false;}
            }
        };
    }
    private record() {
        const files=[...this.session.saved].sort(([a],[b])=>a<b?-1:a>b?1:0);
        return JSON.stringify([1,this.location,this.identity,files]);
    }
    private persist(next:string|null) {
        // Keep very large workspaces session-only. The native record reader
        // accepts 64 MiB and UTF-8 may require three bytes per UTF-16 cell.
        if (next && next.length>16*1024*1024) next=null;
        if (!this.directory || next===this.before) return;
        Rad.directory(this.directory,true);
        Rad.save(this.directory,this.leaf,this.before,next);
        this.before=next;
    }
    open(created:Files|undefined,ask:()=>Decision):boolean {
        // Do not silently adopt recovered source or external files added in
        // the window between project creation and the first scan.
        const template=created && new Map(created);
        template?.delete(".folder.jsonc");
        if (!this.session.dirty && (template?equal(template,this.session.saved):this.before===this.record())) {
            try {this.check();this.persist(this.record());this.granted=true;return true;}
            catch { /* Offer restricted access when execution checks fail. */ }
        }
        return this.decide(ask());
    }
    decide(choice:Decision):boolean {
        if (choice==="cancel") return false;
        this.granted=false;
        if (choice==="trust") {
            this.check();
            this.persist(this.record());
            this.granted=true;
        } else if (this.before) this.persist(null);
        return true;
    }
    private check() {
        const {root,saved}=this.session;
        const fresh=scan(root,true);
        if (Rad.location(root)!==this.location || Rad.identity(root)!==this.identity || !equal(fresh,saved))
            throw Error("Project changed outside Studio. Reopen it before running.");
    }
    require() {
        if (!this.granted) throw Error("Restricted project. Choose Run > Project Trust first.");
        try {this.check();}
        catch (e) {this.granted=false;throw e;}
    }
}
