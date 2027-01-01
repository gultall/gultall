import {Memo,type Canvas} from "./ui.js";

// A local presentation scan keeps typing and member navigation independent of
// compiler latency. Store UTF-16 offsets (TypeScript's coordinate system).
const keywords=new Set(("abstract as async await break case catch class const constructor continue "+
    "declare default delete do else enum export extends false finally for from function get if "+
    "implements import in instanceof interface keyof let module namespace new null of override "+
    "private protected public readonly return satisfies set static super switch this throw true "+
    "try type typeof var void while with yield").split(" "));
const types=new Set("any bigint boolean never number object string symbol undefined unknown".split(" "));
const token=/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n\u2028\u2029]*|"(?:\\[\s\S]|[^"\\\n\r])*"?|'(?:\\[\s\S]|[^'\\\n\r])*'?|`(?:\\[\s\S]|[^`\\])*`?|[$_\p{ID_Start}][$\p{ID_Continue}]*|\b(?:0[xob][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?n?)/gu;
interface Span {start:number;end:number;color:number}

export function scan(text:string) {
    const spans:Span[]=[];
    let maskedEnd=false;
    const masked=text.replace(token,(s:string,start:number)=>{
        const comment=s.startsWith("/"),string='"\'`'.includes(s[0]);
        const color=comment?0x8bc89a:string?0xf1bb89:keywords.has(s)?0x87bfff:
            types.has(s)||/^[A-Z]/.test(s)?0x6fdac9:/^[0-9]/.test(s)?0xd8b0ff:0;
        if (color) spans.push({start,end:start+s.length,color});
        if (comment || string) maskedEnd=start+s.length===text.length;
        return comment||string?s.replace(/[^\r\n]/g," "):s;
    });
    return {masked,spans,maskedEnd};
}

// Compiler positions count UTF-16 units in the original file. Memo selections
// count Unicode scalars in text whose CRLF and CR line breaks are normalized.
export function scalar(text:string,index:number):number {
    return Array.from(text.slice(0,index).replace(/\r\n?/g,"\n")).length;
}

interface Mark {start:number;end:number;label:string;warning?:boolean}
interface Row {text:string;start:number;spans:Span[]}

// Tab stops and glyph advances are shared by painting and pointer hit testing.
// All other scalars, including missing glyphs, occupy one cell.
function nextColumn(col:number,ch:string) {return col+(ch==="\t"?4-col%4:1);}
function column(text:string,count=Infinity) {
    let col=0;
    for (const ch of text) {
        if (count--<=0) break;
        col=nextColumn(col,ch);
    }
    return col;
}

export class SourceEditor extends Memo {
    // Completion may select an entire token before replacing it. Undo
    // belongs at the user's insertion point, including mid-token commits.
    beforeEdit=0;
    override replaceSelection(text:string,caret=this.selectionCaret) {
        this.beforeEdit=caret;
        super.replaceSelection(text);
    }
    private cached?:string;
    private lines:Row[]=[];
    private cell=9;
    private gutter=34;
    private cursor={x:0,y:0,height:20};
    marks:Mark[]=[];
    breakpoint?:(line:number)=>boolean;
    toggleBreakpoint?:(line:number)=>void;
    constructor(...args:ConstructorParameters<typeof Memo>) {
        super(...args);
        const down=this.onPointerDown;
        this.onPointerDown=e=>{
            if (this.toggleBreakpoint && e.code===272 && e.x<this.gutter) {
                const line=this.topLine+Math.floor((e.y-2)/this.row);
                if (e.y>=2 && line<this.topLine+this.rows && line<this.rowsForSource().length)
                    this.toggleBreakpoint(line);
                return;
            }
            down?.(e);
        };
    }
    execution=-1;
    caretRect() {return this.cursor;}

    protected override get navigationText() {
        return this.text.replace(/[\u2028\u2029]/g,"\n");
    }

    private rowsForSource() {
        if (this.cached!==this.text) {
            this.cached=this.text;
            const {spans}=scan(this.text);
            let start=0,index=0,offset=0;
            this.lines=this.navigationText.split("\n").map(text=>{
                const end=start+text.length,parts:Span[]=[];
                while (index<spans.length && spans[index].end<=start) index++;
                for (let i=index;i<spans.length && spans[i].start<end;i++) {
                    const s=spans[i];
                    parts.push({start:Math.max(0,s.start-start),end:Math.min(end,s.end)-start,color:s.color});
                }
                const row={text,start:offset,spans:parts};
                start=end+1;
                offset+=Array.from(text).length+1;
                return row;
            });
        }
        return this.lines;
    }

    private rowAt(y:number) {
        return this.rowsForSource()[Math.max(0,Math.min(this.lines.length-1,
            this.topLine+Math.floor((y-2)/this.row)))];
    }
    protected override point(x:number,y:number,extend:boolean) {
        const line=this.rowAt(y);
        let col=0,to=line.start;
        for (const ch of line.text) {
            const next=nextColumn(col,ch);
            if (x-this.gutter+this.left<(col+next)*this.cell/2) break;
            col=next;
            to++;
        }
        this.select(extend?this.selectionAnchor:to,to);
    }
    override hintAt(_x:number,y:number) {
        const line=this.rowAt(y),end=line.start+Array.from(line.text).length;
        return this.marks.filter(m=>m.start<=end && Math.max(m.start+1,m.end)>line.start)
            .map(m=>m.label).join(" · ");
    }
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused})=>{
        const lines=this.rowsForSource(),size=this.fontSize;
        const cell=this.cell=g.cellWidth(size);
        const gutter=this.gutter=16+cell*Math.max(2,String(lines.length).length);
        const caret=this.selectionCaret;
        let row=0;
        while (row+1<lines.length && lines[row+1].start<=caret) row++;
        const pos=cell*column(lines[row].text,caret-lines[row].start);
        if (this.reveal) this.topLine=Math.min(row,Math.max(this.topLine,row-this.rows+1));
        this.topLine=Math.max(0,Math.min(lines.length-this.rows,this.topLine));
        this.left=Math.max(0,Math.min(pos,Math.max(this.left,pos+gutter-w+cell+6)));
        this.reveal=false;
        const x=gutter-this.left;
        this.cursor={x:x+pos,y:2+(row-this.topLine)*this.row,height:this.row};
        const ink=0xf2f5f9;
        g.fillRect(0,0,w,h,focused?0x70baff:0x596980);
        const area=g.clip(2,2,Math.max(0,w-4),Math.max(0,h-4));
        area.fillRect(0,0,w,h,0x202936);
        area.fillRect(0,0,gutter-4,h,0x161f2c);
        const field=area.clip(gutter,2,Math.max(0,w-gutter-5),h);
        const labels:string[]=[];
        for (let i=this.topLine;i<Math.min(lines.length,this.topLine+this.rows);i++) {
            const {text,start,spans}=lines[i],y=2+(i-this.topLine)*this.row;
            const label=String(i+1),end=lines[i+1]?.start;
            const n=typeof end==="number"?end-start-1:Array.from(text).length;
            if (this.breakpoint?.(i)) area.fillRect(3,y+4,7,11,0xff4866);
            if (this.execution===i) field.fillRect(gutter,y,w,this.row,0x685121);
            area.cellText(gutter-8-label.length*cell,y+size,label,row===i?ink:0x95a9bc,size);
            const pixel=(at:number)=>x+cell*column(text,Math.max(0,at-start));
            const a=Math.max(this.selectionStart,start),b=Math.min(this.selectionEnd,start+n);
            if (a<b) field.fillRect(pixel(a),y,pixel(b)-pixel(a),this.row,0x22549b);
            // Clip by cells before crossing the native drawing boundary. A
            // token may start far off screen to the left of the viewport.
            let col=0,part=0,offset=0,run="",left=0,color=ink;
            const flush=()=>{if (run) field.cellText(left,y+size,run,color,size);run="";};
            for (const ch of text) {
                const px=x+col*cell;
                if (px>=w) break;
                while (part<spans.length && spans[part].end<=offset) part++;
                const span=spans[part],fg=span && span.start<=offset?span.color:ink;
                if (fg!==color || ch==="\t") flush();
                if (ch!=="\t" && px+cell>gutter) {
                    if (!run) {left=px;color=fg;}
                    run+=ch;
                }
                col=nextColumn(col,ch);
                offset+=ch.length;
            }
            flush();
            for (const m of this.marks) {
                if (m.start>start+n || Math.max(m.end,m.start+1)<=start) continue;
                const rgb=m.warning?0xffce68:0xff6675;
                area.fillRect(4,y+5,5,10,rgb);
                const l=pixel(m.start),r=Math.max(l+cell,pixel(m.end));
                for (let u=Math.max(gutter,l);u<Math.min(w,r);u+=4) {
                    field.line(u,y+size+2,u+2,y+size+4,rgb);
                    field.line(u+2,y+size+4,u+4,y+size+2,rgb);
                }
                if (row===i) labels.push(m.label);
            }
            if (focused && row===i) field.fillRect(this.cursor.x,y,1,this.row,ink);
        }
        this.accessibleName=["Code, line "+(row+1),...labels].join(" · ");
        if (this.rows<lines.length) {
            const height=Math.max(6,Math.floor(h*this.rows/lines.length));
            area.fillRect(w-5,Math.floor((h-height)*this.topLine/(lines.length-this.rows)),4,height,0x596980);
        }
    };
}
