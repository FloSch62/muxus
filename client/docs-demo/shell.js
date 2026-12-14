import { sampleFor } from '../../hack/capture-fakes.mjs';
import { volume } from './hosts.js';

// The terminal is Muxus's normal xterm instance. Its peer only understands this
// list of commands. Nothing typed here is evaluated or sent to a shell.
const green = '\x1b[32m';
const blue = '\x1b[34;1m';
const cyan = '\x1b[36m';
const bold = '\x1b[1m';
const reset = '\x1b[0m';
const help = [
  'status    Show services and uptime',
  'ls, cd, pwd, cat, whoami, hostname, uptime, echo, clear',
  'icat      Display a sample image in the terminal',
  'Edit a file in the file browser, then read it with cat.',
].join('\n');

function status(name) {
  const reading = sampleFor(name);
  const service = { 'db-01': 'postgres', 'cache-01': 'redis', 'build-01': 'runner' }[name] ?? 'edge';
  return [
    bold + 'UNIT              STATE     CPU    MEMORY' + reset,
    (service + '.service').padEnd(18) + green + 'active' + reset + '    3.1%   218M',
    'nginx.service     ' + green + 'active' + reset + '    0.4%    24M',
    'node-exporter     ' + green + 'active' + reset + '    0.2%    18M',
    'backup.timer      \x1b[33mwaiting' + reset + '   -       -',
    '',
    'uptime  ' + bold + Math.floor(reading.uptimeSeconds / 86400) + ' days' + reset + '    load  ' +
      bold + reading.loadAverage.join(' ') + reset,
  ].join('\n');
}

// Only the bundled picture can be written as terminal graphics. Strip terminal
// controls from editable file content and anything pasted into the prompt.
function plain(text) {
  return Array.from(text, c => c === '\n' || c === '\t' || c >= ' ' && (c < '\x7f' || c >= '\xa0') ? c : '').join('');
}

export function shell(name, size, write, exit) {
  const fs = volume(name);
  const history = [];
  let cwd = fs.home;
  let input = '';
  let cursor = 0;
  let position = 0;
  const prompt = () => green + fs.user + '@' + name + reset + ':' +
    blue + cwd.replace(fs.home, '~') + reset + '$ ';

  function run(line) {
    const [cmd, ...args] = line.trim().split(/\s+/);
    const arg = args.filter(item => !item.startsWith('-')).join(' ');
    const path = fs.resolve(arg, cwd);
    const file = fs.get(path);
    switch (cmd) {
      case '': return '';
      case 'help': return help;
      case 'status': return status(name);
      case 'uptime': return 'up ' + Math.floor(sampleFor(name).uptimeSeconds / 86400) + ' days, 1 user';
      case 'hostname': return name;
      case 'whoami': return fs.user;
      case 'pwd': return cwd;
      case 'echo': return args.join(' ');
      case 'cd':
        if (!arg) cwd = fs.home;
        else if (file?.type === 'dir') cwd = path;
        else return 'cd: no such directory';
        return '';
      case 'ls':
      case 'll': {
        if (!file) return 'ls: no such file or directory';
        const long = cmd === 'll' || args.some(item => /^-.*l/.test(item));
        const items = file.type === 'dir' ? fs.list(path) : [file];
        return items.map(item => {
          const dir = item.type === 'dir';
          const mode = dir ? 'drwxr-xr-x' : item.mode === 0o755 ? '-rwxr-xr-x' : '-rw-r--r--';
          const prefix = long ? mode + '  ' + fs.user + '  ' + String(item.size ?? 4096).padStart(5) + '  ' : '';
          const color = dir ? blue : item.mode === 0o755 ? green : item.image ? cyan : '';
          return prefix + color + plain(item.name) + (dir ? '/' : '') + reset;
        }).join(long ? '\n' : '  ');
      }
      case 'cat': return file?.content != null ? plain(file.content).trimEnd() : 'cat: choose a text file from ls';
      case 'kitten':
      case 'icat': {
        const columns = Math.min(72, Math.max(6, size.cols - 3), Math.max(6, (size.rows - 5) * 3));
        const rows = Math.round(columns / 3.6);
        return __PICTURE__.replace('c=COLS,r=ROWS', 'c=' + columns + ',r=' + rows);
      }
      case 'clear': write('\x1b[2J\x1b[3J\x1b[H'); return '';
      case 'exit': exit(); return '';
      default: return 'Sample shell: type help to see the available commands.';
    }
  }

  function submit() {
    write('\r\n');
    if (input) history.push(input);
    if (history.length > 100) history.shift();
    position = history.length;
    const result = run(input);
    input = '';
    cursor = 0;
    write((result ? result.replaceAll('\n', '\r\n') + '\r\n' : '') + prompt());
  }

  function redraw() {
    const back = input.length - cursor;
    write('\r\x1b[2K' + prompt() + input + (back ? '\x1b[' + back + 'D' : ''));
  }

  write(prompt());
  return text => {
    if (text === '\x1b[A' || text === '\x1b[B') {
      position = Math.max(0, Math.min(history.length, position + (text.endsWith('A') ? -1 : 1)));
      input = history[position] ?? '';
      cursor = input.length;
    } else if (text === '\x1b[D') cursor = Math.max(0, cursor - 1);
    else if (text === '\x1b[C') cursor = Math.min(input.length, cursor + 1);
    else if (text === '\x01' || text === '\x1b[H') cursor = 0;
    else if (text === '\x05' || text === '\x1b[F') cursor = input.length;
    else if (text.startsWith('\x1b')) return;
    else {
      for (const char of text) {
        if (char === '\r' || char === '\n') submit();
        else if (char === '\x7f' || char === '\b') {
          if (cursor) {
            input = input.slice(0, cursor - 1) + input.slice(cursor);
            cursor--;
          }
        } else if (char === '\x03' || char === '\x15') {
          if (char === '\x03') write('^C\r\n');
          input = '';
          cursor = 0;
        } else if (char === '\x0c') write('\x1b[2J\x1b[H');
        else if (plain(char) && input.length < 1024) {
          input = input.slice(0, cursor) + char + input.slice(cursor);
          cursor += char.length;
          if (cursor === input.length) write(char);
        }
      }
    }
    redraw();
  };
}
