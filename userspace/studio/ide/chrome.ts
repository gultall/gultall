import {running} from "./run.js";
import {Action,MenuBar,PopupMenu,ToolBar,StatusBar,SystemIcons as icon,editingActions,
        type SystemIcon,type Shortcut} from "./ui.js";
import type {Chrome,Command,Shell} from "./contract.js";

export function chrome(shell:Shell):Chrome {
    const ctrl=(code:number,label:string,shift=false)=>({code,label,ctrl:true,shift});
    const commands=new Map<Command,Action>();
    function command(key:Command,text:string,art?:SystemIcon,shortcut?:Shortcut) {
        const action=new Action({text,icon:art,shortcut,
            available:()=>shell.enabled(key),execute:()=>shell.execute(key)});
        commands.set(key,action);
        return action;
    }

    const create=command("new","New Project",icon.new,ctrl(49,"Ctrl+N"));
    const open=command("open","Open Project",icon.folder,ctrl(24,"Ctrl+O"));
    const save=command("save","Save",icon.save,ctrl(31,"Ctrl+S"));
    const all=command("saveAll","Save All",icon.saveAll,ctrl(31,"Ctrl+Shift+S",true));
    const undo=command("undo","Undo",icon.undo,ctrl(44,"Ctrl+Z"));
    const redo=command("redo","Redo",icon.redo,ctrl(21,"Ctrl+Y"));
    const {cut,copy,paste,selectAll}=editingActions(shell.owner,e=>shell.status(String(e)));
    const code=command("code","View Code",icon.viewCode);
    const design=command("design","View Designer",icon.viewDesigner);
    const form=command("addForm","Add Form",icon.form);
    const unit=command("addUnit","Add Module",icon.module);
    const run=command("run","Debug",icon.run,{code:63,label:"F5"});
    const menu=new MenuBar(100,0,0,1,24,[
        {text:"File",items:[create,open,save,all,
            command("closeTab","Close Tab",undefined,ctrl(17,"Ctrl+W")),
            command("close","Close Project"),new Action({text:"Exit",icon:icon.exit,
                execute:()=>shell.owner.close()})]},
        {text:"Edit",items:[undo,redo,cut,copy,paste,selectAll]},
        {text:"View",items:[code,design,command("toolbox","Toolbox"),command("project","Project"),
                             command("properties","Properties"),command("output","Output")]},
        {text:"Project",items:[form,unit,command("remove","Remove",icon.trash),
            command("resources","Resources…",icon.folder)]},
        {text:"Run",items:[run,command("trust","Project Trust"),
                            command("preview","Preview Component",undefined,ctrl(25,"Ctrl+Shift+P",true)),
            command("plain","Run Without Debugging",undefined,ctrl(63,"Ctrl+F5")),
            command("stop","Stop",icon.stop,{code:63,shift:true,label:"Shift+F5"}),
            command("pause","Pause",icon.pause,ctrl(119,"Ctrl+Break")),
            command("breakpoint","Toggle Breakpoint",undefined,{code:67,label:"F9"}),
            command("over","Step Over",icon.stepOver,{code:68,label:"F10"}),
            command("into","Step Into",icon.stepInto,{code:87,label:"F11"}),
            command("out","Step Out",icon.stepOut,{code:87,shift:true,label:"Shift+F11"}),
            command("immediate","Immediate (Ctrl+G)")]},
    ]);
    // Keep the Run menu and its shortcuts independent of toolbar visibility.
    function tool(key:Command) {
        const action=commands.get(key)!;
        return new Action({text:action.text,icon:action.icon,shortcut:action.shortcut,
            available:()=>action.enabled,execute:()=>action.execute()});
    }
    const launch=tool("run"),stop=tool("stop"),pause=tool("pause");
    const resume=tool("run"),steps=[tool("over"),tool("into"),tool("out")];
    resume.text="Continue";
    const toolbar=new ToolBar(101,0,24,1,33,[create,open,save,all,cut,copy,paste,undo,redo,
                                             launch,stop,pause,resume,...steps,code,design,form,unit]);
    const context=new PopupMenu(102,[save,all,code,design,run]);
    toolbar.contextMenu=context;
    const status=new StatusBar(103,0,0,1,22);
    return {
        controls:[menu,toolbar,context,status],height:57,
        layout(w,h) {
            menu.setBounds(0,0,w,24);
            toolbar.setBounds(0,24,w,33);
            status.setBounds(0,h-22,w,22);
        },
        update(text) {
            const target=running(),paused=!!target?.paused;
            launch.visible=!target;
            stop.visible=!!target;
            pause.visible=!!target?.debug && !paused;
            resume.visible=paused;
            for (const step of steps) step.visible=paused;
            run.text=paused?"Continue":"Debug";
            status.text=text;
            for (const [key,a] of commands) a.checked=shell.checked(key);
        },
        shortcuts:e=>menu.shortcuts(shell.owner,e),
    };
}
