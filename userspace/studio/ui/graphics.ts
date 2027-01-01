import {Appearance} from "./palette.js";
import type {Form} from "./forms.js";
export type Bound<T> = T & {form:Form; source:Canvas};

// Public drawing primitives. Each view inherits both the clip and the
// native paint generation, including views retained by a nested component.
type Draw = (op:number, rgb:number, x:number, y:number, w:number, h:number,
             left:number, top:number, width:number, height:number,
             data?:string | ArrayBuffer) => number;

// IDs mirror PUI_ICON_* in ui.h. Artwork is rendered by the same native
// painter as menu items, including its disabled mask.
export const SystemIcons=Object.freeze({
    generic:0,cut:1,copy:2,paste:3,folder:4,new:5,save:6,trash:7,exit:8,
    information:9,settings:10,undo:11,pointer:12,textBox:13,button:14,form:15,
    module:16,viewCode:17,viewDesigner:18,run:19,redo:20,saveAll:21,
    stop:22,pause:23,stepOver:24,stepInto:25,stepOut:26,
});
export type SystemIcon=typeof SystemIcons[keyof typeof SystemIcons];

export class Graphics {
    constructor(private readonly draw:Draw, private readonly left:number,
                private readonly top:number, private readonly width:number,
                private readonly height:number, private readonly style?:Appearance) {}

    styled(style:Appearance):Graphics {
        return new Graphics(this.draw,this.left,this.top,this.width,this.height,style);
    }

    // Blend stock chrome and text towards the control surface. Keep
    // measurement, image bytes and native command flags untouched.
    muted(background:number):Graphics {
        return new Graphics((op,color,...args)=>{
            if (op===0 || op===1 || op===5 || op===8)
                color=(color & background)+(((color ^ background) & 0xfefefe)>>>1);
            return this.draw(op,color,...args);
        },this.left,this.top,this.width,this.height,this.style);
    }

    clip(x:number, y:number, width:number, height:number):Graphics {
        if (![x,y,width,height].every(Number.isSafeInteger) || width < 0 || height < 0)
            throw new RangeError("invalid clip");
        const left = Math.max(this.left,x), top = Math.max(this.top,y);
        const right = Math.min(this.left+this.width,x+width);
        const bottom = Math.min(this.top+this.height,y+height);
        return new Graphics(this.draw,left,top,Math.max(0,right-left),Math.max(0,bottom-top),this.style);
    }

    // A nested painter sees local coordinates but cannot escape the parent
    // clip or retain its drawing generation beyond this paint callback.
    viewport(x:number,y:number,width:number,height:number):Graphics {
        const clip = this.clip(x,y,width,height);
        return new Graphics((op,color,left,top,w,h,cx,cy,cw,ch,data)=>
            this.draw(op,color,x+left,y+top,op===1?w+x:w,op===1?h+y:h,
                      x+cx,y+cy,cw,ch,data),
            clip.left-x,clip.top-y,clip.width,clip.height,this.style);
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

    icon(x:number,y:number,icon:SystemIcon,enabled=true):void {
        this.submit(7,0,x,y,icon,enabled?1:0);
    }

    // Native dialog artwork and typography, cropped by the current viewport.
    button(x:number,y:number,width:number,height:number,label:string,
           state:{primary?:boolean;focused?:boolean;pressed?:boolean;disabled?:boolean;fontSize?:number}={}):void {
        const flags=(state.primary?1:0)|(state.focused?2:0)|(state.pressed?4:0)|(state.disabled?8:0);
        this.submit(10,(state.fontSize??15)*256+flags,x,y,width,height,label);
    }

    image(x:number,y:number,width:number,height:number,rgba:ArrayBuffer):void {
        this.submit(2,0,x,y,width,height,rgba);
    }

    text(x:number,baseline:number,text:string,color:number,fontSize=15):void {
        const s=this.style;
        if (!s || !text) return void this.submit(5,color,x,baseline,fontSize,0,text);
        const op=s.mono?8:5;
        const draw=(g:Graphics,left:number)=>{
            g.submit(op,color,left,baseline,fontSize,0,text);
            if (s.bold) g.submit(op,color,left+1,baseline,fontSize,0,text);
        };
        // Shear horizontal bands of the same native glyphs, keeping the
        // original advances for caret positions and clipping each band.
        if (s.italic) {
            for (let y=-fontSize;y<fontSize/2;y+=5)
                draw(this.clip(this.left,baseline+y,this.width,5),x+Math.max(0,Math.floor(-y/5)));
        } else draw(this,x);
        if (s.underline || s.strikethrough) {
            const width=this.measureText(text,fontSize);
            if (s.underline) this.fillRect(x,baseline+1,width,1,color);
            if (s.strikethrough) this.fillRect(x,baseline-Math.floor(fontSize/3),width,1,color);
        }
    }

    cellText(x:number,baseline:number,text:string,color:number,fontSize=15):void {
        this.submit(8,color,x,baseline,fontSize,0,text);
    }

    cellWidth(fontSize=15):number {
        return this.submit(9,0,0,0,fontSize,0);
    }

    measureText(text:string,fontSize=15):number {
        if (this.style?.mono) return Array.from(text).length*this.cellWidth(fontSize);
        return this.submit(6,0,0,0,fontSize,0,text);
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
    enabled?:boolean;
}
export interface KeyEvent extends Geometry {
    type:"keyDown" | "keyUp";
    code:number;
    shift:boolean;
    ctrl:boolean;
    repeat:boolean;
    character?:number;
}
export interface PointerEvent extends Geometry {
    type:"pointerDown" | "pointerUp" | "pointerMove" | "pointerCancel" | "wheel";
    inside?:boolean;
    x:number;
    y:number;
    code:number;
    shift:boolean;
    ctrl:boolean;
}
export type CanvasEvent = (Geometry & {type:"paint"; draw:Draw; enabled?:boolean}) | KeyEvent | PointerEvent;
interface Peer {
    form:{dispatch(source:Canvas, event:{type:string}, handler?:Function):void};
    eligible():boolean;
    focus():void;
    capturePointer(enabled:boolean):void;
    invalidate():void;
}

export type Edge = "left"|"top"|"right"|"bottom";
export type Measure = (text:string,size:number,style?:Appearance)=>number;
export interface Rect {x:number; y:number; width:number; height:number}

export class Canvas extends Appearance {
    hovered=false;
    protected override appearanceChanged() { this.refresh(); }
    protected stateGraphics(g:Graphics,enabled=this.enabled) {
        return !enabled && this.styled?g.muted(this.fill??0x202936):g;
    }
    paintGraphics(g:Graphics,width:number,height:number) {
        const fill=this.fill;
        if (fill!==undefined) g.fillRect(0,0,width,height,fill);
        return this.styled?g.styled(this):g;
    }
    anchors:Edge[];
    align:"none"|"client"|Edge = "none";
    minWidth=0; minHeight=0; maxWidth=0; maxHeight=0;
    autoSize=false;
    margin=0;
    page=0;
    visible=true;
    enabled=true;
    accessibleName="";
    hint="";
    hintAt(_x:number,_y:number):string { return this.hint; }
    contextMenu?:{open(form:Form,x:number,y:number):void};
    tabStop=true;
    tabIndex=0;
    siblings:readonly Canvas[]=[];
    bounds:Rect;

    popup(_height:number):Rect|undefined { return undefined; }
    dismissPopup():void {}
    paintPopup(_graphics:Graphics,_bounds:Rect):void {}
    choosePopup(_y:number):void {}
    preferredSize(_measure:Measure):[number,number] { return [this.width,this.height]; }
    protected refresh():void { this.binding?.invalidate(); }
    protected change(handler?:Function):void {
        this.refresh();
        this.binding?.form.dispatch(this,{type:"change"},handler);
    }

    private binding:Peer|null = null;
    onPaint?:(event:Bound<PaintEvent>)=>void;
    onKeyDown?:(event:Bound<KeyEvent>)=>void;
    onKeyUp?:(event:Bound<KeyEvent>)=>void;
    onWheel?:(event:Bound<PointerEvent>)=>void;
    onPointerDown?:(event:Bound<PointerEvent>)=>void;
    onPointerUp?:(event:Bound<PointerEvent>)=>void;
    onPointerMove?:(event:Bound<PointerEvent>)=>void;
    onPointerCancel?:(event:Bound<PointerEvent>)=>void;

    constructor(readonly id:number, readonly x:number, readonly y:number,
                readonly width:number, readonly height:number, readonly flags=0) {
        super();
        this.bounds={x,y,width,height};
        this.anchors=[];
        if (!(flags&4)) this.anchors.push("left");
        if (!(flags&8)) this.anchors.push("top");
        if (flags&5) this.anchors.push("right");
        if (flags&10) this.anchors.push("bottom");
    }

    // Change the design rectangle explicitly. Arrangement still writes only
    // to bounds, so ordinary anchored layouts do not accumulate resize drift.
    setBounds(x:number,y:number,width:number,height:number):void {
        if (![x,y,width,height].every(Number.isInteger) || width<0 || height<0 ||
            Math.max(Math.abs(x),Math.abs(y),width,height)>0x7fffffff)
            throw new RangeError("invalid geometry");
        Object.assign(this,{x,y,width,height});
    }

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
            let active=true;
            const scoped:Draw=(...args)=>{
                if (!active) throw new ReferenceError("paint callback has returned");
                return draw(...args);
            };
            const paint:PaintEvent = {type:"paint",width,height,focused,enabled:event.enabled??this.enabled,
                graphics:this.paintGraphics(new Graphics(scoped,0,0,width,height),width,height)};
            try {
                form.dispatch(this,paint,this.onPaint);
            } finally {
                active=false;
            }
        } else {
            const handlers = {
                wheel:this.onWheel, keyDown:this.onKeyDown, keyUp:this.onKeyUp,
                pointerDown:this.onPointerDown, pointerUp:this.onPointerUp,
                pointerMove:this.onPointerMove, pointerCancel:this.onPointerCancel,
            };
            form.dispatch(this,event,handlers[event.type]);
        }
    }
}
