import {Memo,type Graphics} from "./ui.js";

// A local presentation scan keeps typing and member navigation independent of
// compiler latency. Store UTF-16 offsets (TypeScript's coordinate system).
const keywords=new Set(("abstract as async await break case catch class const constructor continue "+
    "declare default delete do else enum export extends false finally for from function get if "+
    "implements import in instanceof interface keyof let module namespace new null of override "+
    "private protected public readonly return satisfies set static super switch this throw true "+
    "try type typeof var void while with yield").split(" "));
const types=new Set("any bigint boolean never number object string symbol undefined unknown".split(" "));
const token=/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\\n\r])*"?|'(?:\\[\s\S]|[^'\\\n\r])*'?|`(?:\\[\s\S]|[^`\\])*`?|[$_\p{ID_Start}][$\p{ID_Continue}]*|\b(?:0[xob][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?n?)/gu;
interface Span {start:number;end:number;color:number}

export function scan(text:string) {
    const spans:Span[]=[];
    const masked=text.replace(token,(s:string,start:number)=>{
        const comment=s.startsWith("/"),string='"\'`'.includes(s[0]);
        const color=comment?0x8bc89a:string?0xf1bb89:keywords.has(s)?0x87bfff:
            types.has(s)||/^[A-Z]/.test(s)?0x6fdac9:/^[0-9]/.test(s)?0xd8b0ff:0;
        if (color) spans.push({start,end:start+s.length,color});
        return comment||string?s.replace(/[^\r\n]/g," "):s;
    });
    return {masked,spans};
}

export class SourceEditor extends Memo {
    private cached?:string;
    private lines:Span[][]=[];
    protected override paintLine(g:Graphics,x:number,y:number,text:string,row:number):void {
        if (this.cached!==this.text) {
            this.cached=this.text;
            const {spans}=scan(this.text);
            let start=0,index=0;
            this.lines=this.text.split("\n").map(line=>{
                const end=start+line.length,parts:Span[]=[];
                while (index<spans.length && spans[index].end<=start) index++;
                for (let i=index;i<spans.length && spans[i].start<end;i++) {
                    const s=spans[i];
                    parts.push({start:Math.max(0,s.start-start),end:Math.min(end,s.end)-start,color:s.color});
                }
                start=end+1;
                return parts;
            });
        }
        let pos=0,clipped=false;
        const draw=(end:number,color:number)=>{
            if (!clipped && end>pos) {
                const left=x+g.measureText(text.slice(0,pos),this.fontSize);
                if (left<this.bounds.width) g.text(left,y,text.slice(pos,end),color,this.fontSize);
                else clipped=true;
                pos=end;
            }
        };
        for (const s of this.lines[row]) {
            if (clipped) break;
            draw(s.start,0xf2f5f9);
            draw(s.end,s.color);
        }
        draw(text.length,0xf2f5f9);
    }
}
