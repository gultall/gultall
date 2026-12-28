export * from "./forms.js";
import { Canvas, type Bound } from "./graphics.js";
export * from "./graphics.js";

// A standard widget using exactly the surface available to custom controls.
export class Button extends Canvas {
    private pressed = false;
    onClick?: (event:Bound<{type:"click"}>)=>void;

    constructor(id:number,x:number,y:number,width:number,height:number,
                public text:string,flags=0) {
        super(id,x,y,width,height,flags);
        this.onPaint = ({graphics:g,width:w,height:h,focused}) => {
            g.fillRect(0,0,w,h,focused ? 0x70baff : 0x596980);
            g.fillRect(2,2,Math.max(0,w-4),Math.max(0,h-4),this.pressed ? 0x22549b : 0x202936);
            const x = Math.floor((w-g.measureText(this.text))/2);
            g.text(x,Math.floor(h/2)+5,this.text,0xf2f5f9);
        };
        this.onPointerDown = e => {
            if (e.code === 272) {
                this.pressed = true;
                this.invalidate();
            }
        };
        this.onPointerCancel = () => this.release(false);
        this.onPointerUp = e => {
            this.release(e.code === 272 && e.x>=0 && e.x<e.width && e.y>=0 && e.y<e.height);
        };
        this.onKeyDown = e => {
            if (!e.repeat && [28,57,96].includes(e.code)) this.click();
        };
    }

    private release(inside:boolean):void {
        if (!this.pressed) return;
        this.pressed = false;
        this.invalidate();
        if (inside) this.click();
    }

    private click():void {
        this.peer.form.dispatch(this,{type:"click"},this.onClick);
    }
}
