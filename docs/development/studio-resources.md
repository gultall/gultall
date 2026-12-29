# Menus, actions and project resources

## A shared Save command

1. Drag a Button onto Form1. Scroll to **Commands** in the toolbox.
   Add a MenuBar, a ToolBar and a PopupMenu to the component tray.
2. Double-click the MenuBar in the tray or select it and press Enter.
   The menu editor opens over the form. Replace **Type Here** with
   `File` and press Enter. Type `Save`, Enter, `Close`, Enter.
   Each new item creates a reusable Action in the tray.
3. Drag a row to reorder it. Keyboard users can focus the list and
   use the arrows to navigate, Ctrl+arrows to reorder and F2 to
   edit a caption. Delete unlinks an item or removes a menu group.
   The Action remains in the tray. Esc closes the editor.
4. Select the Save item. In Properties, set **shortcut** to `Ctrl+S`,
   choose **save** from the **icon** picker and add a hint. Shortcuts
   accept Ctrl plus a letter, optionally with Shift. Each shortcut must
   be unique on the form.
5. Double-click the Save row or the Action in the tray. Enter this line
   inside the generated execute method.

   ```ts
   MessageBox.show(this, event.source.text);
   ```

6. Return to Design. Open the ToolBar from the tray and click **Bind**
   on its empty row. Choose the same Action. Repeat on the PopupMenu.
   For the Button choose the Action in its **action** property.
   The linked Button's Events view, code selector and double-click
   all use the shared Action's **execute** handler. Changing that
   binding affects every control using the Action. Clear the Button's
   **action** property to give it a separate **click** handler.
7. Run. Press Ctrl+S, then try F10 and Enter, the toolbar, the button
   and a right-click on the button. Each invocation should show one
   dialog. Editing the Action caption updates every view. The first
   PopupMenu is the default context menu. Code can override individual
   controls' `contextMenu` properties.

Command components use the existing form model. The MenuBar's
`properties.items` is an ordered array of objects with a `text` title and
an `items` array of Action IDs. ToolBar and PopupMenu have flat arrays
of Action IDs. A Button's `action` is an Action ID. Renaming a field
keeps these IDs, while deleting an Action unlinks it and leaves its
handler source available. MenuBar, ToolBar and StatusBar reserve space
outside the original control layout.

## Project Resources

Use **Project → Resources → Import** to copy an image or other file
into the project. The resource manager stages the change. Use **Save All**
to publish resources, forms and source together. The normal recovery
and external-change checks apply to binary files.

* Add an Image to the form and choose **resource** in Properties.
  The stock preview and the running app use the same built-in decoder.
  BMP, PNG, GIF, JPEG and WebP have a first-frame preview up to 2048
  pixels per side. Other files are available to code as raw bytes.
* To rename, select the file under **Project → Resources**, change the
  filename and click **Rename**. Keep the resource kind. Studio updates
  nested Image controls, TypeScript references to the generated getter
  and literal calls to `Package.resource`. Code which computes a name
  dynamically needs a manual check.
* **Remove** leaves references intact. Check the project or press F5.
  A missing Image reference in Output opens its form and selects the
  affected control. Undo restores the staged file.

Import the generated module from a form's TypeScript file like this.

```ts
import {Resources} from "../Resources.generated.js";
import {decodeImage, SystemIcons} from "gultall/ui";

// Inside a form method
this.image1.picture = decodeImage(Resources.images.logo);
this.action1.icon = SystemIcons.save;
```

The virtual module lives at the project root. Use `./Resources.generated.js`
from main.ts. Getters return a fresh Uint8Array from the installed package.
The groups are `images`, `icons` for ICO, `fonts` and `files`. The getter
name comes from the filename without its extension. Punctuation becomes
underscores. The resource manager rejects ambiguous names. For preexisting
collisions, use the quoted relative filenames as keys.

## Reproduction

Run the bootstrap QuickJS with the matching staged SDK and a scratch
directory. The fixture drives the menu editor and compiler worker, saves
and recovers a binary asset, renames and removes it and checks the
emitted form with only the packaged bytes available. The host supplies
a test decoder. Check native rendering separately on the guest.

```sh
scratch=$(mktemp -d)
"$qjs" tests/applications/fixtures/resources.mjs "$share" "$scratch" "$qjs"
```

For a guest check, import a recognizable PNG as `logo.png`, bind it to
Image and build. Copy the resulting executable outside the project, move
the original folder away and launch the copy. Check the picture, menu,
shortcut, popup and toolbar on the same form.
