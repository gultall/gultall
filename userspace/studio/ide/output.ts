import {Canvas} from "./ui.js";
import type {Diagnostic} from "./contract.js";

const row=20;

// Locations belong to one workspace revision. Keep the ordinary status log
// separate so a file-looking message can never become a navigation command.
export class Output extends Canvas {
    private log:string[]=[];
    private problems:Diagnostic[]=[];
    private index=-1;
    private top=0;
    private follow=false;
    private version=-1;
    jump?:(item:Diagnostic)=>void;
    describe?:(text:string)=>void;
    get items() {return this.problems;}
    get selected() {return this.problems[this.index];}
    private get count() {return this.problems.length+this.log.length;}
    private get pageSize() {return Math.max(1,Math.floor(this.bounds.height/row));}
    private text(index:number) {
        return this.problems[index]?.label??this.log[index-this.problems.length]??"";
    }
    record(text:string) {
        this.log.push(text);
        if (this.log.length>100) this.log.shift();
        this.follow=!this.problems.length;
    }
    reset() {this.log=[];this.report([], -1);}
    report(items:Diagnostic[],version:number) {
        this.follow=!items.length;
        this.version=version;
        this.problems=items;
        this.index=items.length?0:-1;
        this.top=items.length?0:Math.max(0,this.count-this.pageSize);
        this.accessibleName=this.selected?.label??"Output";
    }
    stale(version:number) {return this.problems.length && this.version!==version;}
    private choose(index:number) {
        this.index=Math.min(this.problems.length-1,Math.max(0,index));
        this.top=Math.max(0,Math.min(this.index,Math.max(this.top,this.index-this.pageSize+1)));
        this.accessibleName=this.selected?.label??"Output";
        if (this.selected) this.describe?.(this.selected.label);
        this.invalidate();
    }
    step(direction:number) {
        if (!this.problems.length) return;
        this.choose((this.index+direction+this.problems.length)%this.problems.length);
        this.jump?.(this.selected);
    }
    override hintAt(_x:number,y:number) {return this.text(this.top+Math.floor(y/row));}
    override onPointerDown:Canvas["onPointerDown"]=e=>{
        const index=this.top+Math.floor(e.y/row);
        if (e.code!==272 || !this.problems[index]) return;
        this.choose(index);
        this.jump?.(this.selected);
    };
    override onWheel:Canvas["onWheel"]=e=>{
        this.follow=false;
        this.top=Math.max(0,Math.min(this.top-e.code,this.count-this.pageSize));
        this.invalidate();
    };
    override onKeyDown:Canvas["onKeyDown"]=e=>{
        if (!this.problems.length) return;
        switch(e.code) {
        case 103: this.choose(this.index-1);break;
        case 108: this.choose(this.index+1);break;
        case 104: this.choose(this.index-this.pageSize);break;
        case 109: this.choose(this.index+this.pageSize);break;
        case 102: this.choose(0);break;
        case 107: this.choose(this.problems.length-1);break;
        case 28: case 96: this.jump?.(this.selected);break;
        }
    };
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused})=>{
        g.fillRect(0,0,w,h,0x161f2c);
        if (this.follow) this.top=Math.max(0,this.count-this.pageSize);
        else this.top=Math.max(0,Math.min(this.top,this.count-this.pageSize));
        for (let i=this.top;i<this.count && (i-this.top)*row<h;i++) {
            const y=(i-this.top)*row,item=this.problems[i];
            if (i===this.index) g.fillRect(0,y,w,row,focused?0x22549b:0x35445e);
            g.text(6,y+15,this.text(i),item?(item.warning?0xffce68:0xffacae):0xe5edf6,14);
        }
    };
}
