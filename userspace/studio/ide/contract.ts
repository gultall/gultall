import type {Form, Canvas} from "./ui.js";
import type {Control, Design} from "./project.js";

export interface Workspace {
    readonly revision:number;
    root:string;
    path:string;
    design:Design;
    files:Map<string,string>;
    owner:Form;
    form:Form;
    toolbox:Form;
    id():string;
    save():void;
    changed():void;
    inspect(control?:Control):void;
    edit(path:string, position?:number):void;
    status(message:string):void;
    showError(message:string):void;
}

export interface Designer {
    surface:Canvas;
    tools:Canvas[];
    run():void;
    select(control?:Control):void;
    refresh():void;
}
