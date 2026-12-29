import {Action,Button,ListBox,PopupMenu,SystemIcons} from "./ui.js";
import {choose,doubleClick} from "./chooser.js";
import type {Navigation,Shell} from "./contract.js";
import type {Canvas,Graphics,Rect,SystemIcon} from "./ui.js";

type Entry=ReturnType<Shell["entries"]>[number];

// A single click selects a candidate without opening a tab. Keep that selection
// across unrelated status updates, but follow an actual document change.
class ProjectList extends ListBox {
    entries:Entry[]=[];
    private active="";
    get current() { return this.entries[this.selectedIndex]; }
    sync(entries:Entry[],active:string) {
        const path=this.active===active?this.current?.path:active;
        this.active=active;
        this.entries=entries;
        this.items=entries.map(e=>"      "+e.name);
        this.selectedIndex=entries.findIndex(e=>e.path===path);
        if (this.selectedIndex<0) this.selectedIndex=entries.findIndex(e=>e.path===active);
        if (this.selectedIndex<this.topIndex || this.selectedIndex>=this.topIndex+this.rows)
            this.topIndex=Math.max(0,this.selectedIndex);
    }
    atRow(y:number) {
        const row=Math.floor(y/this.row);
        return row>=0 && row<this.rows?this.topIndex+row:-1;
    }
    override hintAt(_x:number,y:number) { return this.entries[this.atRow(y)]?.path??""; }
    protected override drawList(g:Graphics,r:Rect) {
        super.drawList(g,r);
        for (let i=0;i<this.rows;i++) {
            const entry=this.entries[i+this.topIndex];
            if (!entry) break;
            g.icon(r.x+6,r.y+i*this.row+4,entry.form?SystemIcons.form:SystemIcons.module);
        }
    }
}

export function navigation(shell:Shell,tools:Canvas[]):Navigation {
    const project=new ProjectList(200,0,0,1,1);
    project.accessibleName="Project";
    function open(view?:"code"|"design") {
        const entry=project.current;
        if (entry && (entry.form || view!=="design"))
            shell.open(entry.path,view??(entry.form?"design":"code"));
    }
    const design=new Action({text:"View Designer",icon:SystemIcons.viewDesigner,execute:()=>open("design")});
    const code=new Action({text:"View Code",icon:SystemIcons.viewCode,execute:()=>open("code")});
    const popup=new PopupMenu(201,[design,code]);
    function viewButton(id:number,label:string,hint:string,icon:SystemIcon,activate:()=>void) {
        const b=new Button(id,0,0,1,1,label);
        b.hint=b.accessibleName=hint;
        b.onClick=activate;
        b.onPaint=({graphics:g,width,height,focused})=>{
            g.fillRect(0,0,width,height,focused?0x426997:0x25364b);
            g.icon(4,6,icon,b.enabled);
            if (label) g.text(21,18,label,b.enabled?0xffffff:0x8390a1,13);
        };
        return b;
    }
    const designer=viewButton(202,"Design","View Designer (Shift+F7)",SystemIcons.viewDesigner,()=>open("design"));
    const source=viewButton(203,"Code","View Code (F7)",SystemIcons.viewCode,()=>open("code"));
    const remove=viewButton(204,"","Remove",SystemIcons.trash,()=>{
        const path=project.current?.path;
        if (!path) return;
        if (shell.selected()!==path) shell.open(path);
        if (shell.selected()===path) shell.execute("remove");
    });
    const form=new Button(205,0,0,1,1,"+ Form");
    const unit=new Button(206,0,0,1,1,"+ Unit");
    form.onClick=()=>shell.execute("addForm");
    unit.onClick=()=>shell.execute("addUnit");
    function availability() {
        designer.enabled=design.enabled=!!project.current?.form;
        source.enabled=code.enabled=remove.enabled=!!project.current;
        form.enabled=shell.enabled("addForm");
        unit.enabled=shell.enabled("addUnit");
    }
    project.onChange=availability;
    const click=doubleClick(shell.owner,()=>open());
    const select=project.onPointerDown!;
    project.onPointerDown=e=>{
        const entry=project.entries[project.atRow(e.y)];
        if (!entry || ![272,273].includes(e.code)) return click();
        select({...e,code:272});
        if (e.code===273) {
            click();
            availability();
            popup.open(shell.owner,project.bounds.x+e.x,project.bounds.y+e.y);
        } else click(entry.path);
    };
    const navigate=project.onKeyDown;
    project.onKeyDown=e=>{
        click();
        if ([28,96].includes(e.code)) open();
        else if (e.code===65) open(e.shift?"design":"code");
        else navigate(e);
    };
    return {controls:[...tools,project,designer,source,form,unit,remove,popup],
        choose:create=>choose(shell,create),startup:()=>choose(shell,true),
        layout(t,p) {
            const column=Math.floor(t.width/2);
            // Designer keeps its original TextBox and Button command IDs.
            [tools[2],tools[0],tools[1]].forEach((c,i)=>{
                const y=i===2?50:6;
                c.visible=column>0 && t.height>=y+40;
                c.setBounds(t.x+Math.floor((column-40)/2)+(i%2)*column,t.y+y,40,40);
            });
            for (const c of [project,designer,source,form,unit,remove])
                c.visible=!!p.width && p.height>=86;
            const half=Math.max(0,Math.floor(p.width/2)-3);
            const bottom=p.y+p.height-29;
            designer.setBounds(p.x+2,p.y+1,half,26);
            source.setBounds(p.x+half+4,p.y+1,half,26);
            project.setBounds(p.x+2,p.y+29,Math.max(0,p.width-4),Math.max(0,p.height-60));
            const width=Math.max(0,half-14);
            form.setBounds(p.x+2,bottom,width,27);
            unit.setBounds(p.x+width+4,bottom,width,27);
            remove.setBounds(p.x+2*width+6,bottom,26,27);
        },
        update() {
            project.sync(shell.entries(),shell.selected());
            availability();
        },
    };
}
