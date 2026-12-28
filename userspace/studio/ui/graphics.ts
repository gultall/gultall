import type {Form} from "./forms.js";
export type Bound<T> = T & {form:Form; source:Canvas};

// Public drawing primitives. Each view inherits both the clip and the
// native paint generation, including views retained by a nested component.
type Draw = (op:number, rgb:number, x:number, y:number, w:number, h:number,
             left:number, top:number, width:number, height:number,
             data?:string | ArrayBuffer) => number;

export class Graphics {
    constructor(private readonly draw:Draw, private readonly left:number,
                private readonly top:number, private readonly width:number,
                private readonly height:number) {}

    clip(x:number, y:number, width:number, height:number):Graphics {
        if (![x,y,width,height].every(Number.isSafeInteger) || width < 0 || height < 0)
            throw new RangeError("invalid clip");
        const left = Math.max(this.left,x), top = Math.max(this.top,y);
        const right = Math.min(this.left+this.width,x+width);
        const bottom = Math.min(this.top+this.height,y+height);
        return new Graphics(this.draw,left,top,Math.max(0,right-left),Math.max(0,bottom-top));
    }

    private submit(op:number, color:number, x:number, y:number, w:number, h:number,
                   data?:string | ArrayBuffer):number {
        return this.draw(op,color,x,y,w,h,this.left,this.top,this.width,this.height,data);
    }

    fillRect(x:number,y:number,width:number,height:number,color:number):void {
        this.submit(0,color,x,y,width,height);
    }

    line(x:number,y:number,toX:number,toY:number,color:number):void {
        this.submit(1,color,x,y,toX,toY);
    }

    image(x:number,y:number,width:number,height:number,rgba:ArrayBuffer):void {
        this.submit(2,0,x,y,width,height,rgba);
    }

    text(x:number,baseline:number,text:string,color:number):void {
        this.submit(3,color,x,baseline,0,0,text);
    }

    measureText(text:string):number {
        return this.submit(4,0,0,0,0,0,text);
    }
}

interface Geometry {
    width:number;
    height:number;
    focused:boolean;
}
export interface PaintEvent extends Geometry {
    type:"paint";
    graphics:Graphics;
}
export interface KeyEvent extends Geometry {
    type:"keyDown" | "keyUp";
    code:number;
    shift:boolean;
    ctrl:boolean;
    repeat:boolean;
}
export interface PointerEvent extends Geometry {
    type:"pointerDown" | "pointerUp" | "pointerMove" | "pointerCancel";
    x:number;
    y:number;
    code:number;
    shift:boolean;
    ctrl:boolean;
}
export type CanvasEvent = (Geometry & {type:"paint"; draw:Draw}) | KeyEvent | PointerEvent;
interface Peer {
    form:{dispatch(source:Canvas, event:{type:string}, handler?:Function):void};
    focus():void;
    capturePointer(enabled:boolean):void;
    invalidate():void;
}

export class Canvas {
    private binding:Peer|null = null;
    onPaint?:(event:Bound<PaintEvent>)=>void;
    onKeyDown?:(event:Bound<KeyEvent>)=>void;
    onKeyUp?:(event:Bound<KeyEvent>)=>void;
    onPointerDown?:(event:Bound<PointerEvent>)=>void;
    onPointerUp?:(event:Bound<PointerEvent>)=>void;
    onPointerMove?:(event:Bound<PointerEvent>)=>void;
    onPointerCancel?:(event:Bound<PointerEvent>)=>void;

    constructor(readonly id:number, readonly x:number, readonly y:number,
                readonly width:number, readonly height:number, readonly flags=0) {}

    attach(peer:Peer|null):void {
        if (peer && this.binding) throw new Error("control already attached");
        this.binding = peer;
    }

    protected get peer():Peer {
        if (!this.binding) throw new ReferenceError("control is detached");
        return this.binding;
    }

    invalidate():void { this.peer.invalidate(); }
    focus():void { this.peer.focus(); }
    capturePointer(enabled=true):void { this.peer.capturePointer(enabled); }

    dispatch(event:CanvasEvent):void {
        const form = this.peer.form;
        if (event.type === "paint") {
            const {width,height,focused,draw} = event;
            const paint:PaintEvent = {type:"paint",width,height,focused,
                graphics:new Graphics(draw,0,0,width,height)};
            form.dispatch(this,paint,this.onPaint);
        } else {
            const handlers = {
                keyDown:this.onKeyDown, keyUp:this.onKeyUp,
                pointerDown:this.onPointerDown, pointerUp:this.onPointerUp,
                pointerMove:this.onPointerMove, pointerCancel:this.onPointerCancel,
            };
            form.dispatch(this,event,handlers[event.type]);
        }
    }
}
