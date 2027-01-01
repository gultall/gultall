import {freshId, newManifest, projectActions} from "./project.js";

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

function json(value) {
    return JSON.stringify(value, null, 2) + "\n";
}

export function starter(name, console, randomIdBytes) {
    const id = () => freshId(new Uint8Array(randomIdBytes()));
    const files = new Map([
        [newManifest(name), json({
            format:1, id:id(), name, version:"1.0.0", type:console ? "console" : "graphical",
            entry:"main.ts", runtimeApi:1, dependencies:{},
        })],
        [".folder.jsonc", json({actions:projectActions})],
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
