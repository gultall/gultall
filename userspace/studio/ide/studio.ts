import {Button, Form, Label, ListBox, Memo, MessageBox, TextBox,
        type Canvas, type KeyEvent} from "./ui.js";
import type {Control, Design} from "./project.js";
import type {Workspace, Designer} from "./contract.js";
import {designer} from "./designer.js";
import {defaultPath, id, json, modulePath, newProject, Session} from "./session.js";

declare const scriptArgs:string[];

const pathBox=new TextBox(1,6,3,238,28);
const summary=new Label(2,10,35,738,27);
const toolbar=new Form("App Studio",758,92);
let current:Studio|undefined;
let prompting=false;

function status(text:string):void {
    summary.text=text.split("\n")[0];
    if (toolbar.visible) summary.invalidate();
}

function attempt(action:()=>void):void {
    if (prompting) return;
    try { action(); }
    catch (error) {
        const text=String(error);
        status(text);
        ask(text.slice(0,240).match(/.{1,44}/gu)?.join("\n") || "Operation failed","ok");
    }
}

function ask(text:string,buttons:"ok"|"discardCancel"|"saveDiscardCancel") {
    prompting=true;
    try { return MessageBox.show(toolbar,text,{title:"App Studio",buttons}); }
    finally { prompting=false; }
}

function button(id:number,x:number,y:number,w:number,title:string,action:()=>void):Button {
    const b=new Button(id,x,y,w,28,title);
    b.onClick=()=>attempt(action);
    return b;
}

function key(e:KeyEvent):boolean {
    if (e.code===63 || (e.ctrl && e.code===31)) {
        if (!e.repeat) attempt(()=>e.ctrl?active().save():active().run());
        return true;
    }
    return false;
}

function window(title:string,x:number,y:number,w:number,h:number,controls:Canvas[]=[]):Form {
    const f=new Form(title,w,h,controls);
    f.initialBounds=[x,y,w,h];
    f.onKeyDown=key;
    return f;
}

class Studio implements Workspace {
    revision=0;
    readonly id=id;
    readonly owner=toolbar;
    readonly list=new ListBox(1,5,5,162,96);
    private browser:Form;
    private props:Form;
    private readonly fields:Label[]=[];
    private editor?:Form;
    private editorPath="";
    private selected="";
    private selection?:Control;
    private controller!:Designer;
    path="";
    form!:Form;
    toolbox!:Form;

    constructor(readonly session:Session) {
        this.browser=window("Project",610,134,172,200,[
            this.list,
            button(2,5,107,78,"+ Form",()=>this.add(true)),
            button(3,87,107,80,"+ Unit",()=>this.add(false)),
            button(4,5,140,162,"Remove",()=>this.remove()),
        ]);
        this.list.onChange=()=>attempt(()=>this.choose(this.entries()[this.list.selectedIndex]));
        this.fields=["Name","Type","Position","Size","Text"].map((caption,i)=>
            new Label(i+1,8,4+22*i,156,22,caption));
        this.props=window("Properties",610,374,172,144,this.fields);
    }

    get root():string { return this.session.root; }
    get files():Map<string,string> { return this.session.files; }
    get design():Design { return this.session.project.designs.get(this.path)!; }

    status(text:string):void {
        if (current===this) status(text);
    }

    showError(message:string):void {
        this.status(message);
        if (!prompting && current===this)
            ask(message.slice(0,240).match(/.{1,44}/gu)?.join("\n")||"Run failed","ok");
    }

    private entries():string[] { return [...this.session.forms,...this.session.modules]; }

    private select(path:string):void {
        this.selected=path;
        const paths=this.entries();
        this.list.items=paths.map(p=>this.session.project.designs.get(p)?.name??p);
        const i=this.list.selectedIndex=paths.indexOf(path);
        this.list.topIndex=Math.max(0,Math.min(this.list.topIndex,i),i-3);
        if (this.browser.visible) this.list.invalidate();
    }

    inspect(control?:Control):void {
        this.selection=control;
        const [x,y,w,h]=control?.bounds ?? [0,0,...this.design.size];
        const values=[
            control?.name??this.design.name,control?.type??"Form",
            "Left "+x+"   Top "+y, w+" × "+h,
            String(control?.properties.text??""),
        ];
        this.fields.forEach((label,i)=>label.text=values[i]);
        if (this.props.visible) this.fields[0].invalidate();
    }

    private dirty():void {
        this.revision++;
        this.status(this.session.project.manifest.name+"   •   Modified");
    }

    changed():void {
        this.files.set(this.path,json(this.design));
        this.dirty();
    }

    save():void {
        this.session.save();
        this.status("Saved "+this.root);
    }

    run():void { this.controller.run(); }

    edit(path:string,position?:number):void {
        const text=this.files.get(path);
        if (text===undefined) throw Error("Missing module "+path);
        const memo=new Memo(1,0,0,400,210,3);
        memo.text=text;
        if (position!==undefined) {
            const offset=Array.from(text.slice(0,position).replace(/\r\n?/g,"\n")).length;
            memo.select(offset,offset);
        }
        memo.onChange=()=>{
            this.files.set(path,memo.text);
            this.dirty();
        };
        const editor=window(path,196,280,400,234,[memo]);
        if (this.editor?.visible) editor.initialBounds=this.editor.placement();
        this.editor?.close();
        this.editor=editor;
        this.editorPath=path;
        editor.showGrouped(toolbar);
        this.select(path);
    }

    code():void { this.edit(modulePath(this.path,this.design)); }

    private choose(path:string):void {
        if (this.session.forms.includes(path)) this.show(path);
        else this.edit(path);
    }

    show(path=this.path || this.session.forms[0]):void {
        const same=path===this.path;
        const selected=same?this.selection?.id:undefined;
        const old=this.form?.visible?this.form.placement():undefined;
        const tools=this.toolbox?.visible?this.toolbox.placement():undefined;
        this.form?.close();
        this.toolbox?.close();
        this.path=path;
        const [width,height]=this.design.size;
        this.form=window(this.design.name,196,134,width,height);
        if (same && old) this.form.initialBounds=old;
        this.toolbox=window("Toolbox",12,134,168,288);
        if (tools) this.toolbox.initialBounds=tools;
        this.controller=designer(this);
        this.form.controls=[this.controller.surface];
        this.toolbox.controls=this.controller.tools;
        this.form.showGrouped(toolbar);
        this.toolbox.showGrouped(toolbar,true);
        // Form handles are single use. Reopen closed tools with the original
        // controls, retaining their selection and keyboard order.
        for (const key of ["browser","props"] as const) {
            const f=this[key];
            if (f.visible) continue;
            this[key]=window(f.title,...f.initialBounds!,f.controls);
            this[key].showGrouped(toolbar,true);
        }
        this.select(path);
        this.controller.select(this.design.children.find(c=>c.id===selected));
        this.status(this.root+"   •   "+this.design.name);
    }

    private add(form:boolean):void {
        const path=this.session.add(form);
        this.show(form?path:this.path);
        if (!form) this.edit(path);
        this.dirty();
        if (form) this.status("Added "+this.design.name+". Import ./forms/"+this.design.name+
                             ".js from "+this.session.project.manifest.entry+" before Run.");
    }

    private remove():void {
        // A toolbar dialog pumps events for the other documents.
        const {selected,revision}=this;
        const removed=this.session.removal(selected);
        if (ask("Remove on save?\n"+removed.join("\n"),"discardCancel")!=="discard") return;
        if (current!==this || this.revision!==revision || this.selected!==selected) {
            this.status("Remove canceled. Project or selection changed. Review and try again.");
            return;
        }
        this.session.remove(selected);
        if (removed.includes(this.editorPath)) this.editor?.close();
        this.show(removed.includes(this.path)?this.session.forms[0]:this.path);
        this.dirty();
    }

    dispose():void {
        this.revision++;
        for (const f of [this.editor,this.toolbox,this.browser,this.props,this.form]) f?.close();
    }
}

function active():Studio {
    if (!current) throw Error("Create or open a project first");
    return current;
}

function closeProject():boolean {
    if (current?.session.dirty) {
        const project=current,revision=project.revision;
        const answer=ask("Save changes to the project?","saveDiscardCancel");
        if (current!==project || project.revision!==revision) {
            project.status("Close canceled. Project changed. Review and try again.");
            return false;
        }
        if (answer==="save") project.save();
        else if (answer!=="discard") return false;
    }
    current?.dispose();
    current=undefined;
    status("Enter a project folder. Choose New to create it or Open to resume.");
    return true;
}

function load(create:boolean):void {
    if (!closeProject()) return;
    const root=pathBox.text;
    if (create) newProject(root);
    current=new Studio(new Session(root));
    try { current.show(); }
    catch (error) {
        current.dispose();
        current=undefined;
        throw error;
    }
}

pathBox.text=scriptArgs[1]??defaultPath();
toolbar.controls=[
    pathBox,summary,
    button(3,250,3,62,"New",()=>load(true)),
    button(4,318,3,62,"Open",()=>load(false)),
    button(5,386,3,62,"Save",()=>active().save()),
    button(6,454,3,62,"Close",closeProject),
    button(7,522,3,92,"Run  F5",()=>active().run()),
    button(8,621,3,62,"Form",()=>active().show()),
    button(9,689,3,62,"Code",()=>active().code()),
];
toolbar.initialBounds=[12,4,758,92];
toolbar.onClosing=e=>{
    e.cancel=true;
    attempt(()=>{ e.cancel=!closeProject(); });
};
toolbar.onKeyDown=key;
toolbar.show();
if (scriptArgs[1]) attempt(()=>load(false));
else closeProject();
