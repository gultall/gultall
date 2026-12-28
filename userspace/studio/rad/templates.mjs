import {freshId} from "./project.js";

const main = `import {Application} from "gultall/ui";
import Document from "./forms/Document.js";

new Application().run(new Document());
`;

const owner = `import {DocumentForm} from "./Document.generated.js";

export default class Document extends DocumentForm {
    closeButton_click(): void {
        this.close();
    }
}
`;

const folder = {folder:true};
const actions = [
    {name:"Open in App Studio", command:"/bin/rad", args:["open", folder], default:true},
    {name:"Run Project", command:"/bin/rad", args:["run", folder]},
    {name:"Build Project", command:"/bin/rad", args:["build", folder]},
];

function json(value) {
    return JSON.stringify(value, null, 2) + "\n";
}

// These UUIDs identify projects and designer objects. They grant no access.
function id() {
    return freshId(Uint8Array.from({length:16}, () => Math.floor(Math.random() * 256)));
}

export function starter(name, console) {
    const files = new Map([
        ["project.json", json({
            format:1, id:id(), name, version:"1.0.0", type:console ? "console" : "graphical",
            entry:"main.ts", runtimeApi:1, dependencies:{},
        })],
        [".folder.jsonc", json({actions})],
        ["main.ts", console ? 'print("Hello,", scriptArgs[1] ?? "world");\n' : main],
    ]);
    if (!console) {
        const button = id();
        files.set("forms/Document.form.json", json({
            format:1, id:id(), module:"Document.ts", name:"Document", size:[400,240],
            children:[{
                id:button, type:"Button", name:"closeButton", bounds:[12,12,96,28],
                anchors:["left","top"], tabIndex:0, properties:{text:"Close"},
            }],
            bindings:[{id:id(), source:button, event:"click", handler:"closeButton_click"}],
        }));
        files.set("forms/Document.ts", owner);
    }
    return files;
}
