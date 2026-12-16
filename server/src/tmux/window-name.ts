const ESC = 0x1b;
const NAME = 0x6b;
const BACKSLASH = 0x5c;
const CANCEL = 0x18;
const SUBSTITUTE = 0x1a;

/** A name longer than this is no name: whatever started it is let go of. */
const MAX_NAME_BYTES = 4096;

/**
 * Takes the window names out of what a pane prints.
 *
 * `ESC k name ESC \` is how a program names its window under screen, and tmux
 * takes it for the same. Shells do it before every command where `TERM` says
 * screen or tmux, as oh-my-zsh does. tmux reads the name and passes the bytes
 * on as they are; a terminal that is not tmux knows no such sequence and
 * prints the name, so every command's output would begin with its own name.
 *
 * A pane's output arrives in pieces that may end anywhere, so what is not
 * decided yet is kept for the next piece: a lone ESC at the end of one may be
 * the start of a name.
 */
export class WindowNameFilter {
  private state: 'text' | 'escape' | 'name' | 'name-escape' = 'text';
  private length = 0;

  /** The piece without the window names in it. The same buffer when there is nothing to take out. */
  push(data: Buffer): Buffer {
    if (this.state === 'text' && !data.includes(ESC)) return data;
    const out = Buffer.allocUnsafe(data.length + 1);
    let size = 0;
    for (const byte of data) {
      switch (this.state) {
        case 'text':
          if (byte === ESC) this.state = 'escape';
          else out[size++] = byte;
          break;
        case 'escape':
          if (byte === NAME) {
            this.state = 'name';
            this.length = 0;
          } else {
            // Any other sequence is the terminal's to read.
            out[size++] = ESC;
            if (byte !== ESC) {
              out[size++] = byte;
              this.state = 'text';
            }
          }
          break;
        case 'name':
          if (byte === ESC) this.state = 'name-escape';
          else if (byte === CANCEL || byte === SUBSTITUTE || ++this.length > MAX_NAME_BYTES) this.state = 'text';
          break;
        case 'name-escape':
          if (byte === BACKSLASH) {
            this.state = 'text';
          } else if (byte === NAME) {
            // Another name began before this one ended.
            this.state = 'name';
            this.length = 0;
          } else {
            // Another sequence cut the name short, and is the terminal's to read.
            out[size++] = ESC;
            if (byte === ESC) this.state = 'escape';
            else {
              out[size++] = byte;
              this.state = 'text';
            }
          }
          break;
      }
    }
    return out.subarray(0, size);
  }

  /**
   * Start over at what tmux holds of a sequence that is not complete yet,
   * which is where a pane's screen was read: what the pane prints next
   * carries on from there.
   */
  resume(pending: Buffer): Buffer {
    this.state = 'text';
    this.length = 0;
    return this.push(pending);
  }
}
