import {Application,Form,MessageBox} from "./forms.js";
import {Button,Label,ListBox,TextBox} from "./widgets.js";

declare const NativeWindow:{
    directory(path:string):string[];
    pathKind(path:string):number;
    home():string;
};

type Mode="Open"|"Save"|"Folder";
const join=(dir:string,leaf:string)=>(dir==="/"?"":dir)+"/"+leaf;

abstract class PathDialog {
    abstract readonly mode:Mode;
    title="";
    fileName="";
    fileFilter?:(name:string)=>boolean;

    private prepare(initial?:string) {
        const folder=this.mode==="Folder";
        const path=new TextBox(1,12,10,360,28,1);
        const go=new Button(2,380,10,56,28,"Go",4);
        const up=new Button(3,444,10,64,28,"Up",4);
        const list=new ListBox(4,12,46,496,198,3);
        const name=new TextBox(5,12,252,496,28,9);
        name.visible=!folder;
        const info=new Label(6,12,288,288,30,"",9);
        const ok=new Button(7,314,288,92,30,folder?"Select":this.mode,12);
        const cancel=new Button(8,416,288,92,30,"Cancel",12);
        const form=new Form(this.title||(folder?"Select Folder":this.mode+" File"),
                            520,352,[path,go,up,list,name,info,ok,cancel]);
        let current="",result:string|null=null;
        name.text=this.fileName;
        const warn=(message:string)=>{
            info.text=message;
            if (form.visible) info.invalidate();
        };
        const browse=(target:string)=>{
            if (!target.startsWith("/")) return warn("Enter an absolute path");
            while (target.length>1 && target.endsWith("/")) target=target.slice(0,-1);
            let entries:string[];
            try { entries=NativeWindow.directory(target); }
            catch { warn("Cannot list this directory"); return; }
            list.items=entries.filter(s=>s.endsWith("/") || (!folder && (!this.fileFilter || this.fileFilter(s)))).sort();
            current=target;
            path.text=target;
            pending=undefined;
            list.topIndex=0;
            list.selectedIndex=-1;
            if (form.visible) list.invalidate();
            warn("");
        };
        function selection() {
            const item=list.items[list.selectedIndex];
            if (item?.endsWith("/")) return join(current,item.slice(0,-1));
        }
        function enter() { browse(selection()??path.text); }
        const accept=()=>{
            if (path.text!==current || !current) { browse(path.text); return; }
            const sub=selection();
            if (sub && !folder) { browse(sub); return; }
            if (!folder && (!name.text || name.text.includes("/") || [".",".."].includes(name.text)))
                return warn("Enter a file name");
            if (!folder && this.fileFilter && !this.fileFilter(name.text))
                return warn("Choose a matching file");
            const target=folder?(sub??current):join(current,name.text);
            const kind=NativeWindow.pathKind(target);
            if (folder?kind!==2:this.mode==="Open"?kind!==1:kind!==0 && kind!==1)
                return warn("Unavailable or invalid selection");
            if (this.mode==="Save" && kind===1 &&
                MessageBox.show(form,"Replace the existing file?",{buttons:"yesNo",icon:"warning"})!=="yes") return;
            result=target;
            form.close("ok");
        };
        list.onChange=()=>{
            if (!selection()) name.text=list.items[list.selectedIndex]??"";
        };
        const pick=list.onPointerDown!;
        let pending:{item:string}|undefined;
        list.onPointerDown=e=>{
            const row=Math.floor(e.y/(list.fontSize+7));
            const item=list.items[list.topIndex+row];
            if (e.code!==272 || !item || row>=Math.floor(list.height/(list.fontSize+7))) return;
            pick(e);
            if (pending?.item===item) {
                pending=undefined;
                if (selection()) enter();
                else accept();
            } else {
                const current=pending={item};
                Application.timer(form.peer,550,()=>{ if (pending===current) pending=undefined; });
            }
        };
        go.onClick=()=>path.text===current?enter():browse(path.text);
        up.onClick=()=>browse(current.slice(0,current.lastIndexOf("/"))||"/");
        ok.onClick=accept;
        cancel.onClick=()=>form.close();
        form.onKeyDown=e=>{
            if (e.code===1) { form.close(); return true; }
            if (e.code!==28 && e.code!==96) return false;
            if (form.activeControl===list && selection()) enter();
            else if (form.activeControl===path) browse(path.text);
            else if (!(form.activeControl instanceof Button)) accept();
            else return false;
            return true;
        };
        path.text=initial||NativeWindow.home();
        browse(path.text);
        return {form,selected:()=>result};
    }

    show(owner:Form,initialDirectory?:string):string|null {
        const dialog=this.prepare(initialDirectory);
        return dialog.form.showModal(owner)==="ok"?dialog.selected():null;
    }

    async showAsync(owner:Form,initialDirectory?:string):Promise<string|null> {
        const dialog=this.prepare(initialDirectory);
        return await dialog.form.showModalAsync(owner)==="ok"?dialog.selected():null;
    }
}

export class OpenDialog extends PathDialog { readonly mode="Open"; }
export class SaveDialog extends PathDialog { readonly mode="Save"; }
export class FolderDialog extends PathDialog { readonly mode="Folder"; }
