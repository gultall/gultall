import {Notes} from "./notes.js";
const a = new Notes(), b = new Notes();
a.clear(a);
if (a.body.text !== "" || b.body.text !== "keep") throw Error("lost instance isolation");
