import {Button, SystemIcons, palette, type Canvas, type Graphics, type Rect} from "./ui.js";
import type {Toolbox} from "./contract.js";

// Small glyphs use only toolkit primitives so the same drawing works inside
// the inert surface and the component tray. Preserve the original system IDs.
export function glyph(g:Graphics,type:string,enabled=true) {
    const ink=enabled?0xeaf4ff:0x95a3b6,blue=enabled?0x71c0ff:0x72849a;
    const line=(x:number,y:number,a:number,b:number,c=ink)=>g.line(x,y,a,b,c);
    function box(x=1,y=3,w=16,h=12) {
        line(x,y,x+w-1,y);line(x,y,x,y+h-1);line(x,y+h-1,x+w-1,y+h-1);line(x+w-1,y,x+w-1,y+h-1);
    }
    const fill=(x:number,y:number,w:number,h:number)=>g.fillRect(x,y,w,h,blue);
    const rows=()=>{ for (const y of [5,8,11]) fill(4,y,9,1); };
    switch(type) {
    case "Pointer":g.icon(2,2,SystemIcons.pointer,enabled);break;
    case "TextBox":g.icon(2,2,SystemIcons.textBox,enabled);break;
    case "Button":g.icon(2,2,SystemIcons.button,enabled);break;
    case "Label":g.text(3,15,"A",ink,16);break;
    case "Memo":box();rows();fill(14,5,1,4);break;
    case "CheckBox":box(2,3,13,13);line(4,9,7,12,blue);line(7,12,16,2,blue);break;
    case "RadioButton":line(5,2,12,2);line(5,15,12,15);line(2,5,2,12);line(15,5,15,12);
        line(2,5,5,2);line(12,2,15,5);line(2,12,5,15);line(12,15,15,12);fill(6,6,6,6);break;
    case "ComboBox":box(1,4,16,9);fill(3,7,6,2);line(10,7,12,9);line(12,9,14,7);break;
    case "ListBox":box();rows();fill(3,7,12,3);break;
    case "ListView":box();rows();for (const y of [5,8,11]) line(2,y,3,y);break;
    case "TreeView":line(3,3,3,14);line(3,7,9,7);line(3,13,9,13);fill(1,1,5,4);fill(8,5,8,4);fill(8,11,8,4);break;
    case "DataGrid":box();line(9,4,9,13);fill(2,6,14,2);fill(2,10,14,1);break;
    case "Image":box();line(2,13,7,7,blue);line(7,7,13,13,blue);fill(11,5,3,3);break;
    case "Shape":box(1,2,10,10);fill(7,7,10,10);break;
    case "Canvas":box();line(6,13,16,3,blue);line(7,13,16,4,blue);break;
    case "SpinBox":box();g.text(3,13,"1",ink,12);line(11,7,13,5);line(13,5,15,7);line(11,10,13,12);line(13,12,15,10);break;
    case "Slider":line(1,9,16,9);fill(5,4,4,11);break;
    case "ScrollBar":box(0,6,18,6);fill(5,7,5,4);line(2,8,3,8);line(14,8,15,8);break;
    case "ProgressBar":box(0,5,18,8);fill(2,7,10,4);break;
    case "DatePicker":box();fill(2,5,14,2);line(5,1,5,4);line(12,1,12,4);fill(7,9,3,3);break;
    case "TimePicker":box(2,2,14,14);line(9,4,9,9,blue);line(9,9,13,11,blue);break;
    case "FontPicker":g.text(0,14,"T",ink,16);g.text(9,15,"t",blue,13);break;
    case "ColorPicker":g.fillRect(1,2,9,9,enabled?0xea8383:ink);g.fillRect(8,2,9,9,enabled?0x80d598:blue);fill(5,8,9,9);break;
    case "Panel":box();line(2,13,15,13,blue);break;
    case "GroupBox":box(1,5,16,11);fill(3,3,9,4);break;
    case "TabControl":box(1,6,16,10);box(1,2,7,5);fill(9,3,6,2);break;
    case "Splitter":box();fill(7,4,3,10);break;
    case "GridPanel":box();line(9,4,9,13,blue);line(2,9,15,9,blue);break;
    case "FlowPanel":box();fill(3,5,4,3);fill(9,5,5,3);fill(3,10,8,3);break;
    case "Timer":box(3,4,12,13);fill(7,1,4,3);line(9,6,9,10);line(9,10,6,12);break;
    case "OpenDialog":g.icon(2,2,SystemIcons.folder,enabled);fill(3,14,12,2);break;
    case "SaveDialog":g.icon(2,2,SystemIcons.save,enabled);break;
    case "FolderDialog":g.icon(2,2,SystemIcons.folder,enabled);break;
    case "Clipboard":g.icon(2,2,SystemIcons.paste,enabled);break;
    case "Action":g.icon(2,2,SystemIcons.run,enabled);fill(1,1,2,15);break;
    case "MenuBar":box();fill(3,5,12,2);fill(4,8,5,5);break;
    case "PopupMenu":box(3,2,12,13);rows();fill(5,7,8,3);break;
    case "ToolBar":box(1,4,16,10);for (const x of [3,8,13]) fill(x,7,3,4);break;
    case "StatusBar":box();fill(2,10,14,4);break;
    case "ImageList":box(0,2,11,9);fill(6,7,11,9);line(7,14,11,10);line(11,10,15,14);break;
    }
}

const titles:Record<string,string>={"Display and drawing":"Display","Input and feedback":"Inputs"};
export function toolbox(make:(type:string,id:number)=>Button,repaint:()=>void):Toolbox {
    const tools=[make("TextBox",41),make("Button",42),make("Pointer",43)];
    const groups=new Map<string,Button[]>([["Standard",[tools[2],tools[0],tools[1]]]]);
    for (const [type,info] of Object.entries(palette)) {
        if (type==="TextBox" || type==="Button") continue;
        const tool=make(type,400+tools.length);
        tools.push(tool);
        if (!groups.has(info.group)) groups.set(info.group,[]);
        groups.get(info.group)!.push(tool);
    }
    const collapsed=new Set<string>();
    let first=0,limit=0;
    let order:Button[]=[];
    let positions=new Map<Button,number>();
    function scroll(rows:number) {
        first=Math.max(0,Math.min(limit,first+rows));
        repaint();
    }
    const headings=[...groups.keys()].map((name,i)=>{
        const item=new Button(450+i,0,0,1,1,name);
        item.hint=item.accessibleName=name;
        item.onPaint=({graphics:g,width,height,focused})=>{
            g.fillRect(0,0,width,height,focused?0x295e98:0x364960);
            g.text(4,15,(collapsed.has(name)?"+ ":"− ")+(titles[name]??name),0xffffff,12);
        };
        item.onClick=()=>{
            if (collapsed.has(name)) collapsed.delete(name); else collapsed.add(name);
            repaint();
        };
        return item;
    });
    const arrows=[-1,1].map((d,i)=>{
        const b=new Button(460+i,0,0,1,1,d<0?"▲":"▼");
        b.accessibleName=b.hint=d<0?"Scroll toolbox up":"Scroll toolbox down";
        b.onClick=()=>scroll(d);
        return b;
    });
    const all=[...tools,...headings,...arrows];
    for (const item of all) {
        const key=item.onKeyDown;
        item.onWheel=e=>scroll(-e.code);
        item.onKeyDown=e=>{
            if ([103,105,106,108,102,107].includes(e.code)) {
                const at=order.indexOf(item);
                const next=order[e.code===102?0:e.code===107?order.length-1:at+(e.code<106?-1:1)];
                if (next) {
                    if (!next.visible) scroll(positions.get(next)!-first);
                    next.focus();
                }
            } else if ([104,109].includes(e.code)) scroll(e.code===104?-4:4);
            else key?.(e);
        };
    }
    function layout(t:Rect) {
        for (const item of all) item.visible=false;
        if (t.width<40 || t.height<64) return;
        const columns=Math.max(1,Math.floor(t.width/42));
        const rows:Button[][]=[];
        for (const [i,h] of headings.entries()) {
            rows.push([h]);
            if (collapsed.has(h.text)) continue;
            const members=groups.get(h.text)!;
            for (let j=0;j<members.length;j+=columns) rows.push(members.slice(j,j+columns));
        }
        order=rows.flat();
        positions=new Map();
        const heights=rows.map(row=>headings.includes(row[0])?22:36);
        const available=t.height-24;
        let used=0;
        limit=rows.length;
        while (limit && used+heights[limit-1]<=available) used+=heights[--limit];
        first=Math.min(first,limit);
        let top=0;
        rows.forEach((row,i)=>{
            const heading=headings.includes(row[0]);
            row.forEach((item,j)=>{
                positions.set(item,i);
                item.tabIndex=order.indexOf(item)+1;
                if (i<first || top+heights[i]>available) return;
                item.visible=true;
                const width=heading?t.width:Math.floor(t.width/columns);
                const offset=heading?0:Math.floor((width-34)/2);
                item.setBounds(t.x+width*j+offset,t.y+top,heading?width:34,heights[i]-2);
            });
            if (i>=first) top+=heights[i];
        });
        arrows.forEach((b,i)=>{
            const w=Math.floor(t.width/2);
            b.visible=limit>0;
            b.setBounds(t.x+i*w,t.y+t.height-24,w-1,23);
        });
    }
    return Object.assign(all,{layout});
}
