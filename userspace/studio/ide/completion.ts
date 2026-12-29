import type {SourceEditor} from "./syntax.js";
import {scan} from "./syntax.js";
import {Application,type Graphics,type KeyEvent,type Rect} from "./ui.js";
import type {Workspace} from "./contract.js";

export interface Suggestion {
    label:string;
    kind:string;
    detail?:string;
    recommended?:boolean;
}
type Operation="complete"|"signature";
type Query=(operation:Operation,offset:number,accept:(items:Suggestion[])=>void,current:()=>boolean)=>void;
type Context={operation:Operation;before:string;after:string;path:string;files:Map<string,string>};
type List={context:Context;items:Suggestion[]};

const identifier=/^[$_\p{ID_Continue}]*$/u;
const row=21,footer=23;
const ink=0xeef5ff,accent=0xffda92;
const icons:Record<string,[number,string[]]>={
    property:[0x89cafa,["   ####","  # # #"," #  ###","####   ","#  #   ","#  #   ","####   "]],
    method:[0xe8adff,["  ###  "," #   # ","#     #","#  #  #","#     #"," #   # ","  ###  "]],
    event:[0xffdf70,["   ### ","  ###  "," ###   ","###### ","  ###  "," ##    ","#      "]],
    field:[0x94dfa9,["#######","#     #","# ### #","#     #","# ### #","#     #","#######"]],
    type:[0x7adcd9,["  ###  "," ## ## ","##   ##","#######","#  #  #","#  #  #"," ######"]],
    constant:[0xffbb86,["  ###  "," #   # "," #   # ","#######","### ###","### ###","#######"]],
    keyword:[0x92baff,["       ","  # #  "," #   # ","#     #"," #   # ","  # #  ","       "]],
};
function glyph(g:Graphics,x:number,y:number,kind:string) {
    const [color,shape]=icons[kind]??icons.field;
    shape.forEach((line,i)=>{
        for (let j=0;j<line.length;j++) if (line[j]==="#") g.fillRect(x+2*j,y+2*i,2,2,color);
    });
}

// Reuse only the exact compilation context. The typed identifier is a local
// filter, so even a slow reply can be used as long as only that prefix changed.
function same(a:Context,b:Context) {
    if (a.operation!==b.operation || a.path!==b.path || a.before!==b.before ||
        a.after!==b.after || a.files.size!==b.files.size) return false;
    for (const [path,text] of a.files) if (b.files.get(path)!==text) return false;
    return true;
}

export function completion(editor:SourceEditor,host:()=>Workspace|undefined,file:()=>string,query:Query) {
    let active:Context|undefined,version=-1,prefix="",items:Suggestion[]=[],matches:Suggestion[]=[];
    let automatic=true,all=false,selected=0,top=0,rows=0;
    let box:Rect|undefined,loading=false;
    const cache:List[]=[];
    const start=()=>Array.from(editor.text).slice(0,editor.selectionCaret).join("");
    const valid=()=>active && version===host()?.revision && file()===active.path;
    const name=editor.accessibleName||"Code";

    function dismiss() {
        if (!active) return;
        active=box=undefined;
        loading=false;
        selected=top=0;
        matches=items=[];
        editor.accessibleName=name;
        editor.invalidate();
    }
    editor.dismissPopup=dismiss;
    function filter() {
        const pattern=prefix.toLowerCase();
        const visible=items.filter(i=>i.label.toLowerCase().startsWith(pattern) ||
            i.kind==="constant" && /^["']/.test(i.label) && i.label.slice(1).toLowerCase().startsWith(pattern));
        const recommended=visible.filter(i=>i.recommended);
        matches=all || !recommended.length?visible:recommended;
        selected=top=0;
        box=undefined;
        editor.invalidate();
    }
    function begin(operation:Operation,manual=false) {
        const ws=host(),path=file();
        if (!ws || !path) return;
        dismiss();
        const before=start();
        prefix=operation==="complete"?/[$_\p{ID_Continue}]*$/u.exec(before)![0]:"";
        const left=before.slice(0,before.length-prefix.length);
        const files=new Map(ws.files);
        files.delete(path);
        const context={operation,path,before:left,after:editor.text.slice(before.length),files};
        active=context;
        version=ws.revision;
        all=manual;
        const hit=cache.find(entry=>same(entry.context,context));
        if (hit) {items=hit.items;filter();return;}
        const eol=ws.files.get(path)?.match(/\r\n?|\n/)?.[0]??"\n";
        const current=()=>context===active && host()===ws && !!valid();
        // Fast replies paint just the list. A cold compiler should give
        // feedback without stealing focus or intercepting normal input.
        if (operation==="complete") {
            try {
                Application.timer(ws.owner.peer,150,()=>{
                    if (current() && !items.length) {loading=true;editor.invalidate();}
                });
            } catch { /* Feedback is optional when timer slots are full. */ }
        }
        query(operation,left.replaceAll("\n",eol).length,result=>{
            if (!current()) return;
            loading=false;
            if (!result.length) {
                dismiss();
                if (manual) ws.status("No results");
                return;
            }
            // Bound retained generations of project text. Strings are shared
            // with the document store until the corresponding file changes.
            cache.unshift({context,items:result});
            if (cache.length>6) cache.pop();
            items=result;
            filter();
        },current);
    }
    function changed() {
        if (!editor.visible || editor!==host()?.owner.activeControl) {dismiss();return;}
        const before=start(),after=editor.text.slice(before.length);
        if (active && before.startsWith(active.before) && after===active.after) {
            // A signature describes this argument throughout its edit. A
            // nested call, member access or argument change starts a new query.
            if (active.operation==="signature" && !/[.,();\n]/.test(before.slice(active.before.length))) {
                version=host()!.revision;
                return;
            }
            const suffix=before.slice(active.before.length);
            if (active.operation==="complete" && identifier.test(suffix)) {
                version=host()!.revision;
                prefix=suffix;
                filter();
                return;
            }
        }
        dismiss();
        if (!automatic || !/[.(,= ]$/.test(before)) return;
        const {masked:code,maskedEnd}=scan(before);
        if (maskedEnd) return;
        if (code.endsWith(".") && !/(?:^|[^$_\p{ID_Continue}])\d[\d_]*\.$/u.test(code) && !code.endsWith(".."))
            begin("complete");
        else if (/[,(]$/.test(code)) begin("signature");
        else if (/(?:[^=!<>]= *|\b(?:return|case|new|extends|implements) )$/.test(code))
            begin("complete");
    }
    function commit(index:number) {
        if (!valid() || !matches[index]) {dismiss();return;}
        const item=matches[index],end=editor.selectionCaret;
        const next=item.label;
        const tail=/^[$_\p{ID_Continue}]*/u.exec(active!.after)![0];
        dismiss();
        editor.select(end-Array.from(prefix).length,end+Array.from(tail).length);
        editor.replaceSelection(next,end);
    }
    function move(to:number) {
        selected=Math.max(0,Math.min(matches.length-1,to));
        editor.invalidate();
    }
    function key(e:KeyEvent) {
        if (!valid()) {dismiss();return false;}
        if (e.code===1) {dismiss();return true;}
        if (matches.length && active?.operation==="complete") {
            if (e.ctrl && e.code===57 && !e.shift) {all=!all;filter();return true;}
            if (!e.ctrl && !e.shift) {
                if ([28,96,15].includes(e.code)) {commit(selected);return true;}
                if ([103,108,104,109].includes(e.code)) {
                    const step=e.code===104||e.code===109?Math.max(rows,1):1;
                    move(selected+(e.code===103||e.code===104?-step:step));
                    return true;
                }
            }
        }
        if ([102,103,104,105,106,107,108,109].includes(e.code) || (e.ctrl && e.code===30)) dismiss();
        return false;
    }
    const down=editor.onPointerDown,wheel=editor.onWheel;
    editor.onPointerDown=e=>{
        if (valid() && box && e.code===272 && active?.operation==="complete" &&
            e.x>=box.x && e.x<box.x+box.width && e.y>=box.y && e.y<box.y+box.height) {
            const i=Math.floor((e.y-box.y)/row);
            if (i<rows) commit(top+i);
            else {all=!all;filter();}
            return;
        }
        dismiss();
        down?.(e);
    };
    editor.onWheel=e=>{
        if (valid() && box && active?.operation==="complete" &&
            e.x>=box.x && e.x<box.x+box.width && e.y>=box.y && e.y<box.y+box.height)
            move(selected-e.code);
        else {dismiss();wheel?.(e);}
    };
    const paint=editor.onPaint!;
    editor.onPaint=e=>{
        paint(e);
        if (!valid() || !e.focused || (!loading && !matches.length)) return;
        const caret=editor.caretRect();
        if (loading) {
            const w=Math.min(172,e.width),x=Math.max(0,Math.min(caret.x,e.width-w));
            const y=caret.y+caret.height+footer<=e.height?caret.y+caret.height:caret.y-footer;
            const g=e.graphics.viewport(x,y,w,footer);
            g.fillRect(0,0,w,footer,0x1d2b40);
            g.text(6,16,"Loading suggestions…",ink,14);
            return;
        }
        const below=e.height-caret.y-caret.height;
        const up=below<Math.min(6,matches.length)*row+footer && caret.y>below;
        const room=up?caret.y:below;
        const signature=active?.operation==="signature";
        rows=Math.min(matches.length,8,Math.floor((room-footer)/row));
        if (rows<1 || caret.y<0 || caret.y>=e.height) {box=undefined;return;}
        const width=Math.min(signature?440:330,e.width),height=rows*row+footer;
        const x=Math.max(0,Math.min(caret.x,e.width-width)),y=up?caret.y-height:caret.y+caret.height;
        box={x,y,width,height};
        const g=e.graphics.viewport(x,y,width,height);
        g.fillRect(0,0,width,height,0x86a4c7);
        g.fillRect(1,1,width-2,height-2,0x1d2b40);
        top=Math.max(0,Math.min(selected,Math.max(top,selected-rows+1)));
        const item=matches[selected],kind=item.kind;
        for (let i=0;i<rows;i++) {
            const s=matches[i+top],dy=i*row;
            if (i+top===selected) g.fillRect(1,dy+1,width-2,row-1,0x225ea0);
            if (!signature) glyph(g,6,dy+4,s.kind);
            g.text(signature?6:25,dy+16,s.label,ink,14);
        }
        const tab=signature?"":(all?"All":"Common")+" "+(selected+1)+"/"+matches.length;
        const dx=signature?6:Math.ceil(g.measureText(tab,13))+16;
        g.text(6,height-7,tab,accent,13);
        g.text(dx,height-7,(signature?"":kind+" ")+(item.detail??""),ink,13);
        editor.accessibleName=name+" — "+tab+" "+kind+" "+item.label+" "+(item.detail??"");
    };
    return {dismiss,changed,key,begin,clear(){dismiss();cache.length=0;},
        toggle(){automatic=!automatic;dismiss();host()?.status("Automatic completion "+(automatic?"on":"off"));}};
}
