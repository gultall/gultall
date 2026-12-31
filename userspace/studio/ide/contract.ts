import type {Form, Canvas, KeyEvent, Rect} from "./ui.js";
import type {Component, Control, Design} from "./project.js";

export interface Diagnostic {
    label:string;
    path?:string;
    component?:string;
    offset?:number;
    length?:number;
    warning?:boolean;
}
export interface Workspace {
    trace?(text:string):void;
    authorize():void;
    readonly preview:import("./preview.js").Preview;
    report(items:Diagnostic[]):void;
    readonly revision:number;
    root:string;
    path:string;
    design:Design;
    readonly projectName:string;
    files:Map<string,string>;
    owner:Form;
    form:Form;
    toolbox:Form;
    id():string;
    save():void;
    changed():void;
    sourceChanged(path:string,text:string,before:number,after:number):void;
    selectedControl?():string|undefined;
    commands?(item:Component):void;
    inspect(control?:Component):void;
    commands?(item:Component):void;
    edit(path:string, position?:number):void;
    status(message:string):void;
    showError(message:string):void;
}

export type EventChoice={name:string;events:string[];offset:number};
export interface CodeEditor {
    line():number;
    warm(file:string):void;
    inspectHandlers(item:Component|Design,receive:(choices:EventChoice[])=>void):void;
    renameControl(item:Component,name:string):void;
    controls:Canvas[];
    layout(x:number,y:number,w:number,h:number):void;
    renameAsset(before:string,after:string,done:(files:Map<string,string>)=>void):void;
    open(path:string,position?:number,length?:number):void;
    diagnostics(items:Diagnostic[]):void;
    reset():void;
    focus():void;
    restoreCaret(file:string,position:number):void;
    hide():void;
    shortcuts(event:KeyEvent):boolean;
}

export type Toolbox=Canvas[] & {layout(area:Rect):void};
export interface Designer {
    surface:Canvas;
    pageMenu:Canvas;
    tools:Toolbox;
    run():void;
    select(control?:Component,keep?:boolean):void;
    selection():Component[];
    collection(control:Control):void;
    grid:number;
    refresh():void;
    restore(x:number,y:number):void;
    scroll():[number,number];
}

export type Command="plain"|"pause"|"stop"|"breakpoint"|"over"|"into"|"out"|"immediate"|"trust"|"preview"|"new"|"open"|"save"|"saveAll"|"close"|"closeTab"|"run"|"addForm"|"addUnit"|
    "resources"|"remove"|"code"|"design"|"undo"|"redo"|"output"|"toolbox"|"project"|"properties";
export interface Shell {
    owner:Form;
    execute(command:Command):void;
    enabled(command:Command):boolean;
    checked(command:Command):boolean;
    load(root:string,create:boolean):boolean;
    open(path:string,view?:"code"|"design"):void;
    entries():{path:string;name:string;form:boolean}[];
    selected():string;
    workspace():Workspace|undefined;
    attempt(action:()=>void):void;
    status(message:string):void;
}
export interface Navigation {
    selectedPath():string|undefined;
    controls:Canvas[];
    layout(toolbox:Rect,project:Rect):void;
    update():void;
    choose(create:boolean):void;
    startup():void;
}
export interface Chrome {
    controls:Canvas[];
    height:number;
    layout(width:number,height:number):void;
    update(status:string):void;
    shortcuts(event:KeyEvent):boolean;
}
