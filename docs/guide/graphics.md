---
icon: lucide/image
---

# Images in the terminal

Run `kitten icat chart.png` on a host with kitty's `icat` installed.
The picture appears inside your SSH terminal. You can also preview files
with yazi, ranger or `timg`. See the [matplotlib example](#examples).

<figure markdown="span">
  ![yazi previewing a picture in an SSH session](../assets/screenshots/kitty-graphics.png#only-light){ .shadow }
  ![yazi previewing a picture in an SSH session](../assets/screenshots/kitty-graphics-dark.png#only-dark){ .shadow }
  <figcaption>yazi on a remote host, previewing a picture through the kitty protocol, with no local file involved.</figcaption>
</figure>

## Supported protocols

**Kitty graphics protocol.** Direct transmission (`a=T`), chunked payloads, optionally
zlib-compressed, in PNG or raw RGB/RGBA. Placements support **z-index**, including negative
z drawn below the text layer, explicit **cell sizing** (`c=`/`r=`), and the delete commands
that let an application clean up after itself.

**Sixel** and **iTerm2 inline images** are handled by the same addon.

**Cell metrics.** Tools discover the pixel size of a cell through `CSI 14 t` / `CSI 16 t`
when the PTY reports no pixel size. `icat` uses this to determine how many columns an image
occupies.

## Implementation

xterm.js 6.1 streams the APC payload into the Image Addon. Chunks are parsed incrementally,
base64 decoding runs through WebAssembly, and the result is drawn as a
terminal-buffer-aware canvas layer.

Images scroll with the buffer, survive resizes, and are dropped when their lines leave the
scrollback.

## Inline previews in full-screen programs

Programs can move a kitty image while you scroll by removing its placement (`d=i`)
and placing it again (`a=p`). Muxus keeps the image data for that move. When the
program sends a shorter preview at the edge of the screen, the exposed rows show
the text underneath.

Start the program with its usual command. New local shells and integrated SSH
shells advertise `TERM_PROGRAM=muxus-kitty` so programs that check for kitty can
enable previews. Rex keeps its own terminal name. Muxus also defaults
`PI_IMAGE_PROTOCOL` to `kitty` and `PI_HYPERLINKS` to `1` in the shells it starts
locally, over SSH and in native tmux tabs. You can override these settings in
your shell startup file. Reattaching to a running shell leaves its settings alone.

Some programs disable images when they detect tmux. First try the program's
kitty graphics option. In a [tmux tab](tmux.md#what-is-different-in-a-tmux-tab)
opened directly by Muxus, you can also try this for a single invocation,
replacing `your-command` with the program name.

```bash
env -u TMUX -u TMUX_PANE TERM_PROGRAM=muxus-kitty your-command
```

This hides tmux from the program and its children, which can affect commands
that need to find the current pane. Keep it out of your shell startup files.
After reattaching, the program may need to redraw its previews.

## Limits

A single kitty transmission is capped at **64 MiB**. Each terminal keeps a bounded image
store, larger for the visible tab than for background tabs. When the store fills, the oldest
images are evicted. The text buffer is not affected.

## Examples

On a host with kitty's `icat` kitten:

```bash
kitten icat chart.png
```

With Python and matplotlib, the kitty backend draws into the session:

```bash
python -c "import matplotlib; matplotlib.use('module://matplotlib-backend-kitty'); \
import matplotlib.pyplot as plt; plt.plot([1,4,9,16]); plt.show()"
```

Any tool that emits a kitty escape sequence works without additional software, down to a
shell script that writes one to stdout.

!!! tip "File managers"

    yazi and ranger detect the protocol automatically, so image previews in a remote file
    manager render inline instead of falling back to ASCII art.
