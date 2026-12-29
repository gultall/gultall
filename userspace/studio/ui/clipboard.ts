declare const NativeWindow:{
    clipboard():string;
    clipboard(text:string):void;
};

/** Synchronous UTF-8 text transfer on an open desktop connection. */
export class Clipboard {
    static readText():string { return NativeWindow.clipboard(); }
    static writeText(value:string):void { NativeWindow.clipboard(value); }
    readText():string { return Clipboard.readText(); }
    writeText(value:string):void { Clipboard.writeText(value); }
}
