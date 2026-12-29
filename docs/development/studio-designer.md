# Build a greeting in App Studio

Launch App Studio. On **New**, leave **Blank Application** selected.
Enter the project name, choose an existing parent folder under **Location**
and press **Create**. App Studio creates a new project folder and opens
Form1 with a TypeScript module that already imports `MessageBox`.

1. Drag **TextBox** from the toolbox onto Form1. Drag **Button** below it.
   Hover over a symbol to see its name. You can also click a tool and
   then click a point on the form, or Tab to a tool and press Enter to
   insert a control. Choose **Pointer** to return to selection.
2. Drag each control by its body to move it. Drag the lower-right corner
   to resize it. Properties shows the selected control's name and bounds.
   An empty text box displays its name only on the design surface.
3. Double-click the button. Type this line inside the new click method.

   ```ts
   MessageBox.show(this, this.textBox1.text);
   ```

4. Press **F5** or choose **Run**. Type `Hello, Gultall!` in the new app
   and click its button. Dismiss the message, change the text and repeat.
5. Close the running window. Choose **File → Close Project**, press Ctrl+O
   and double-click the folder under **Recent**. Double-click the button
   to revisit the same method.

Run saves the project first. It invokes `rad build` in a separate process
and launches the resulting executable only after a successful check and build.
For example, replace the line with `this.textBox1.text = 42;` and press F5.
The error names the file and line. The edited source remains available and
the previous executable stays closed. Restore the line and press F5 again.
Editing or changing projects while compiling invalidates the pending launch.

## Current scope

The surface hosts top-level text boxes and buttons. It invokes their stock
painters without evaluating application code. Other kinds can appear as
labels. Use the conventional exported default class extending the generated
form base for automatic handler insertion. The binding stores the control's
persistent ID and the method name. An unresolved existing binding opens the
source for repair. The designer never regenerates `main.ts`.

## Focused host check

After a normal image build, set `SDK` to its corresponding directory under
`build/developer-tools/`. Run from the repository root.

```sh
"$SDK"/bootstrap/quickjs-*/qjs tests/applications/fixtures/navigation.mjs "$PWD/$SDK/stage/usr/share/gultall"
"$SDK"/bootstrap/quickjs-*/qjs tests/applications/fixtures/designer.mjs "$PWD/$SDK/stage/usr/share"
```

These checks cover chooser and Project keyboard and pointer input, recent
project preferences, stock rendering, drag cancellation, geometry, handler navigation,
TypeScript compilation, packaging, failed builds and stale completion handling.
The fixture simulates native input and process results. Use the steps above
in a running guest to verify native input, persistence and launching.
