// A logical document may own both a design and a source module. Keep exact
// UTF-16 strings (including original line endings), never generated code.
export type Files=Map<string,string>;
export type Change=[path:string,before:string|null,after:string|null];

export function changes(before:Files,after:Files):Change[] {
    const result:Change[]=[];
    for (const path of new Set([...before.keys(),...after.keys()])) {
        const a=before.get(path)??null,b=after.get(path)??null;
        if (a!==b) result.push([path,a,b]);
    }
    return result;
}

export function apply(files:Files,list:Change[],forward:boolean):Files {
    const result=new Map(files);
    for (const [path,before,after] of list) {
        const value=forward?after:before;
        if (value===null) result.delete(path);
        else result.set(path,value);
    }
    return result;
}

// These are normalized editor scalar positions, independent of disk EOLs.
export type Carets={path:string;before:number;after:number};
interface Transaction {
    carets?:Carets;
    documents:Set<string>;
    list:Change[];
    cost:number;
}

function overlap(a:Set<string>,b:Set<string>):boolean {
    for (const key of a) if (b.has(key)) return true;
    return false;
}

export class History {
    private previous:Transaction[]=[];
    private future:Transaction[]=[];

    push(documents:Set<string>,list:Change[],carets?:Carets):void {
        if (!list.length) return;
        // Invalidate dependent redo steps too, including multi-document edits.
        const blocked=new Set(documents);
        for (let i=this.future.length-1;i>=0;i--) {
            const step=this.future[i];
            if (!overlap(blocked,step.documents)) continue;
            for (const key of step.documents) blocked.add(key);
            this.future.splice(i,1);
        }
        const cost=list.reduce((sum,[,a,b])=>sum+(a?.length??0)+(b?.length??0),0);
        this.previous.push({documents,list,cost,carets});
        // Bound old revisions independently of active/dirty buffers. Retain at
        // least the latest edit even when a large paste exhausts the budget.
        let total=this.previous.reduce((sum,t)=>sum+t.cost,0);
        while (this.previous.length>1 && (this.previous.length>512 || total>8*1024*1024))
            total-=this.previous.shift()!.cost;
    }

    private index(steps:Transaction[],path:string):number {
        for (let i=steps.length-1;i>=0;i--) {
            const step=steps[i];
            if (!step.documents.has(path)) continue;
            // Never undo half of a coordinated edit or clobber subsequent
            // changes in a different affected tab.
            for (let j=i+1;j<steps.length;j++)
                if (overlap(step.documents,steps[j].documents)) return -1;
            return i;
        }
        return -1;
    }

    can(path:string,redo:boolean):boolean {
        return this.index(redo?this.future:this.previous,path)>=0;
    }

    move(path:string,redo:boolean,accept:(list:Change[],carets?:Carets)=>void):boolean {
        const from=redo?this.future:this.previous;
        const to=redo?this.previous:this.future;
        const i=this.index(from,path);
        if (i<0) return false;
        accept(from[i].list,from[i].carets);
        to.push(...from.splice(i,1));
        return true;
    }

    forget(path?:string):void {
        // Removing a shared step breaks the chain of prior versions on
        // every affected tab. Never apply an older before-image across a gap.
        for (const stack of [this.previous,this.future]) {
            const blocked=new Set(path?[path]:[]);
            for (let i=stack.length-1;i>=0;i--) {
                const step=stack[i];
                if (path && !overlap(blocked,step.documents)) continue;
                for (const key of step.documents) blocked.add(key);
                stack.splice(i,1);
            }
        }
    }
}
