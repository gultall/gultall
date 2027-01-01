# Desktop and applications

## Launch desktop programs

Open **Menu** from the taskbar, with Ctrl+Escape, or by tapping the Windows key.
Choose **Programs** or type the program name. Right-click a program for **Add
to Desktop** or **Add to Quick Launch**. Middle-click or right-click a Quick
Launch shortcut to remove it. Shortcuts are saved for the signed-in account.
The [launcher guide](../development/launcher.md#register-a-program) covers
program registration and icons.

Hover over a window button for half a second to preview the active tab,
even if the window is covered or minimized. Right-click the button for
**Restore**, **Minimize**, **Maximize** and **Close**. Press Escape or click
outside to dismiss the menu. Choosing **Close** brings the window forward
so you can respond to any unsaved-work prompt.
Left-click switches to a window or minimizes
the active one. Middle-click asks the application to close the window,
including its usual prompts for unsaved work.

Drag a file or folder from File Manager onto the desktop to create a shortcut
in `~/Desktop`. Double-click a shortcut to use the target's usual File Manager
action. Right-click empty desktop space to arrange icons, create a folder, or
open Appearance and show or hide Trash, Home, or Filesystem.

In File Manager, **Delete** moves the selected item to Trash. **Shift+Delete**
asks for confirmation before permanent deletion. Double-click **Trash** on
the desktop to restore or permanently delete individual items. If Restore
cannot use the original location, pick another folder. **Trash → Empty** asks
for confirmation. Holding **Shift** while choosing **Empty** skips confirmation.

Editor, Paint, Terminal and File Manager share [tab controls](tabs.md).
Use Ctrl+Page Up and Ctrl+Page Down to switch tabs.

The system image bundles **PDF Viewer**, **Image Viewer**, **Font Viewer**, **JSON Editor**,
[**Hex Editor**](hex-editor.md), **Calculator**, and **Screenshot**. Open them from Programs or Menu search.
Screenshot saves a PNG to the signed-in user's home. Print Screen uses the
same capture path.

To view monochrome emoji, select **DejaVuSans** in
Font Viewer's left pane, then select **Emoticons** in the alphabetical
middle pane. The right pane shows the glyphs.
[Terminal and Editor font settings](../../config/README.md#terminal-and-editor-fonts)

## Check network activity

Click the monitor icon beside the clock, or right-click it and choose
**Network Activity**. The icon shows a red cross when disconnected,
yellow dots while configuring, a blue L for link-local connectivity,
a green check for an assigned non-link-local address, or a question
mark when status is unavailable. A green check describes the local
configuration. It does not guarantee Internet access.

The window shows each interface's IPv4 and IPv6 addresses, family states,
upload and download speeds, and byte totals. Rates need two consecutive
samples and include network control traffic. Use the mouse wheel or arrow
keys to scroll. Escape closes the window and keeps the tray icon.
See [numeric ping](shell.md#check-network-connectivity) for a reachability test.

## Make a picture with Stickers

Open **Stickers** from Programs or type `stickers` in Terminal. Drag a
picture onto the page or click a picture and then click the page. Use
the arrows beside **Vehicles** to find more sheets, including **Words**.
The four little landscapes at the bottom change the background. **Save PNG**
exports the picture while keeping the pieces movable until you close the window.

To add your own sheet, create a folder such as `~/Stickers/Dinosaurs`, put
small PNGs inside it, and reopen Stickers. To ship a sheet in the system
image, put it under `config/stickers/<theme>/` and run `just build-system`.
See the [Stickers manual](../../userspace/commands/definitions/stickers.md) for
keyboard controls and image limits.

## Play Checkers or Minesweeper

Launch **Checkers** or **Minesweeper** from Menu. In Checkers, select an
ivory piece to see its legal destinations. Take a capture if one is
available and follow any additional jumps with the same piece. **Game →
High Scores** shows completed matches.

In Minesweeper, left-click to reveal a tile or right-click to flag it.
Left-click a revealed number with the right number of neighboring flags
to reveal its other neighbors. **Game** lets you start a new board, change
difficulty, or view the fastest win at each difficulty. Both games store
results in your home directory.

## Play Sand & Sparks

Open **Sand & Sparks** from Menu or run `sand-sparks` in Terminal. Pick a
material from the sidebar and drag on the canvas. Scatter **Soil**, plant rows
of trees, flowers, or backpacks, or mix **Slime** with other materials.
Open **Scenes** from the
**World** menu for a forest fire, a dam break, or a volcano. Double-click
**Water** or **Lava** to place springs or vents that keep pouring. Click the
same material again to switch back to painting. Use **Undo** to rewind to
before your last stroke.

Running worlds keep advancing in the background, even under other windows.
Minimize a window to suspend its world. Restore it to continue from the same
point. If you pressed **Pause**, press **Play** to start it again.

Resize or maximize the window for a larger canvas. **Save World** in the
**World** menu uses the standard file dialog to save a `.sparks` file.
Open a saved world from **World → Open World** or double-click the file in
File Manager. It opens paused so you can look around before pressing **Play**.

## Edit Markdown

Open a `.md` or `.markdown` file in Editor to see its source and live preview
side by side. **View → Markdown Preview** toggles the right pane. Scroll the
pane under the pointer and use the bottom scrollbar to read wide tables or
code blocks. Save writes the edited UTF-8 source.

## Read PDFs

Double-click a PDF in File Manager or choose **Menu → Programs → PDF Viewer**
and press **Ctrl+O**. Try `/usr/share/documents/Guide.pdf`. Use **Page Up**
and **Page Down** to turn pages or **Ctrl+G** to enter a page number. Zoom
with **+** and **−**. **Reader View** fits the width and scrolls continuously.
**Page View** fits one whole page. Use the wheel or Up and Down arrows to
scroll in small steps or turn pages when a whole page fits in Page View.
See [PDF support and limits](pdf-viewer.md) or run
`man pdf-viewer` in Terminal.

## View images

Open **Image Viewer** from Programs or search, or run `image-viewer PATH`
in Terminal. The viewer opens PNG, JPEG, BMP, GIF and WebP files and shows
their original dimensions. The **View** menu has zoom controls and
shortcuts. Scroll to zoom around the pointer and drag to pan. **Ctrl+O**
opens another path. Try the sample images in `/usr/share/wallpapers`.
[Image Viewer guide](image-viewer.md)

## Control Panel and hardware

Open **Menu → Settings → Control Panel**. The icons are grouped by task.
Double-click an icon or select it with the arrow keys and press Enter.
Narrowing the window wraps the icons within each group. Scroll to see
the remaining entries. Closing Control Panel leaves its applets open.

Choose **System → Hardware** to see the device inventory. Click a category
or select it and press Enter to expand or collapse it. PCI names are
looked up offline. Numeric IDs and bus addresses help distinguish similar
devices. A name alone does not indicate that a driver is active.

In Terminal, run `lspci` for names, `lspci -nn` for names with IDs or
`lspci -n` for IDs alone. System and `lspci` use the same offline database
at `/usr/share/hwdata/pci.bin`. If the file is missing or invalid, both
still show class descriptions and numeric IDs in their standard views.

In Hardware, expand **USB devices** for devices on the native USB host.
Press F5 to refresh. Run `lsusb` in Terminal to see the same USB identities.

[System and settings guide](control-panel.md) · [USB input and device identification](../architecture/usb-input.md)

## Switch between open windows

Task buttons show the application icon and window title. Click a minimized
window’s button to restore it. Ctrl+Alt+Shift+Esc restarts the panel and
launcher while open application windows stay in place.

Hold Alt and press Tab to highlight the previously active window. Keep Alt
held and press Tab or Shift+Tab to cycle. Release Alt to activate the selected
window, including minimized windows, or press Escape to cancel. See the
[window switching guide](window-switching.md).

Right-click a window button to use its [application commands](../development/taskbar-actions.md).
**New Document** adds an Editor tab. In Terminal, **New Terminal** opens
another window and **New Tab** uses the selected window’s directory setting.
File Manager’s **Open Home** and **Open Trash** open separate windows.
If the original window was minimized, click its task button to see a new tab.

## File Manager

Open **File Manager** from Menu → Programs or search. Double-click folders
to browse in the current window, or choose **New Window** to browse in
parallel. Right-click an item to transfer it, inspect Properties, or
choose an application with **Open With**. Properties remains available when folder actions cannot be read. See
[recovering a USB folder](shell.md#recover-a-folder-on-a-usb-disk) for a folder
owned by an account from another installation. Properties shows ownership and
edits ACLs, including per-tag rules and folder defaults. Folders can also
declare actions such as viewing an album. See the
[Folder Actions guide](folder-actions.md).
[File Manager guide](file-manager.md)

## Find files or folders

Open **Menu → Find → Files or Folders…**. Enter a starting directory and
a filename pattern, then press Enter or choose **Find**. Use **Browse…** to
choose the starting folder. Stop a running search
to keep the matches already found. Select a result to open Terminal at that
location, open it with its associated application, or edit a regular file. [Find guide](find.md)

## Open and Save dialogs

Use **Open**, **Save** on a new document, or **Save As** to browse the
filesystem. Type a file name in the current folder, an absolute path, or
a path starting with `~/`. Save asks before replacing an existing file.
Escape or title-bar Close dismisses the dialog.
[Shared dialogs guide](../development/file-dialogs.md)

## Use the graphical clipboard

Use **Edit → Copy** and **Edit → Paste** to transfer text or images between
applications. Editor, File Manager, Paint text drafts, and dialog text fields
use Ctrl+X for Cut. Font Viewer copies
the selected character. File Manager and Find offer **Copy Path** for a full
pathname. Open **Clipboard Viewer** from Programs to inspect or clear
history. Set the history size under **Menu → Preferences → Clipboard**.
Choose **App → Settings** in Terminal to configure multiline paste. [Clipboard guide](../development/clipboard.md)

## Undo edits and insert emoji

In Editor, choose **Edit → Undo** or press **Ctrl+Z**. Undo restores
the previous text, caret and selection. If Undo returns to the last saved
revision, the modified indicator clears. Holding Tab inserts a literal tab
on each repeat in the document pane.

Choose **Edit → Insert Emoji…** and search by name. Use the arrow keys and
Enter, or select a result with the pointer and choose **Insert**. Escape
closes the picker. Editor treats each grapheme as one unit for navigation
and deletion, and preserves UTF-8 when copying or saving. [Editor and emoji design](../design/editor-history.md)

## Lock the desktop

Press **Ctrl+Alt+Del** and choose **Lock computer**. Enter the signed-in account's
password to return to the same windows and running jobs. The same dialog
offers **Log out**, **Shut down**, **Restart**, and **Cancel**.
[Session locking guide](locking.md)

## Manage Administrator sign-in

On an installed machine, the designated owner can run
`administrator status` from their direct login. Run
`administrator enable-sign-in` to verify the owner's password and enroll the
initial Administrator password. The Administrator login can edit machine
files on the primary data volume and install launchers under
`/usr/local/launcher`. Run `administrator disable-sign-in` from the owner's
login to clear the built-in verifier. Keep the launch policy separately with
`administrator set-policy FILE`. [Command manual](../../userspace/commands/definitions/administrator.md)

## Run an application as another account

Right-click an application in Menu's Programs list or search results, or
right-click its desktop shortcut. Choose **Run As…**, enter the target's
account name, and choose **Run**. When policy requires a password, the
trusted prompt identifies whose password to enter and which program it
will authorize. Press Escape to cancel either dialog.

The application opens in the current desktop with the target's file access
and home directory. Ordinary launches continue to use the signed-in account.
Timeout rules require a fresh password comparison for each graphical launch.
