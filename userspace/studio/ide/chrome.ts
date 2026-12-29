import {Button,Label} from "./ui.js";
import type {Chrome,Command,Shell} from "./contract.js";

export function chrome(shell:Shell):Chrome {
    const status=new Label(100,0,0,1,1);
    const commands:[Command,string][]=[
        ["new","New"],["open","Open"],["save","Save"],["saveAll","Save All"],["close","Close"],
        ["undo","Undo"],["redo","Redo"],["run","Run F5"],
        ["toolbox","Tools"],["project","Project"],["properties","Props"],
    ];
    const buttons=commands.map(([command,caption],i)=>{
        const b=new Button(101+i,0,0,1,1,caption);
        b.onClick=()=>shell.execute(command);
        return b;
    });
    return {
        controls:[...buttons,status],height:36,
        layout(w,h) {
            const size=Math.max(1,Math.min(75,Math.floor(w/buttons.length)));
            buttons.forEach((b,i)=>b.setBounds(size*i,2,Math.max(0,size-2),30));
            status.setBounds(6,h-22,Math.max(0,w-12),22);
        },
        update(text) {
            status.text=text;
            buttons.forEach((b,i)=>b.enabled=shell.enabled(commands[i][0]));
        },
        shortcuts:()=>false,
    };
}
