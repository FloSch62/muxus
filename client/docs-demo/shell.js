import { sampleFor } from '../../hack/capture-fakes.mjs';
import { chart } from './chart.js';
import { releases, volume } from './hosts.js';

// The terminal is Muxus's normal xterm instance. Its peer only understands this
// list of commands. Nothing typed here is evaluated or sent to a shell.
const green = '\x1b[32m';
const blue = '\x1b[34;1m';
const cyan = '\x1b[36m';
const bold = '\x1b[1m';
const reset = '\x1b[0m';
const help = [
  'status    Show services and uptime',
  './deploy.sh 2.15.0    Roll out a release on a web server',
  'tail -f logs/access.log    Follow the access log',
  'icat      Display a sample image, icat p95.png a chart',
  'ls, cd, pwd, cat, grep, whoami, hostname, uptime, echo, clear',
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

/** What was run last in each shell, for the tour to see. */
export const commands = [];

/** What a program tells Muxus about itself (OSC 7501). The tab shows it. */
const report = fields => '\x1b]7501;' + fields + '\x1b\\';

/** ./deploy.sh: a pull with a progress bar, then a restart. Hosts are not equally fast. */
function deploy(name, release, size) {
  return (write, finish) => {
    const pace = { 'web-01': 1, 'web-02': 0.78, 'web-03': 1.2, 'web-04': 0.9 }[name] ?? 1;
    const width = Math.max(8, Math.min(28, size.cols - 26));
    const started = performance.now();
    let timer;
    write(bold + '==>' + reset + ' pulling edge:' + release + '\r\n');
    const pull = () => {
      const done = Math.min(1, (performance.now() - started) * pace / 2600);
      const filled = Math.round(done * width);
      write('\r' + cyan + '━'.repeat(filled) + reset + '\x1b[90m' + '━'.repeat(width - filled) + reset + ' ' +
        String(Math.round(done * 100)).padStart(3) + '%  ' + (done * 42.1).toFixed(1).padStart(4) + ' MB' +
        report('state=working:app=deploy.sh:progress=' + Math.round(done * 100)));
      timer = done < 1 ? setTimeout(pull, 70) : setTimeout(restart, 250);
    };
    const restart = () => {
      write('\r\n' + bold + '==>' + reset + ' restarting edge\r\n');
      timer = setTimeout(() => {
        releases.set(name, { release, at: Date.now() });
        const file = volume(name).get(volume(name).home + '/docker-compose.yml');
        if (file) volume(name).add(file.path, file.content.replace(/(edge:)[\w.-]+/, '$1' + release));
        write(green + '✓' + reset + ' ' + name + ' runs edge ' + bold + release + reset + '\r\n' +
          report('state=done:app=deploy.sh'));
        finish();
      }, 900 / pace);
    };
    pull();
    return () => {
      clearTimeout(timer);
      write(report('state=clear'));
    };
  };
}

/** tail -f: requests until Ctrl+C. */
function follow(write) {
  const paths = ['/', '/api/cart', '/api/items/42', '/api/search?q=lamp', '/healthz', '/assets/app.js', '/api/checkout'];
  let count = 0;
  let timer;
  const next = () => {
    count++;
    const path = paths[count * 5 % paths.length];
    const code = count % 13 === 0 ? '\x1b[33m404' : count % 5 === 0 ? cyan + '304' : green + '200';
    const time = new Date().toTimeString().slice(0, 8);
    write('\x1b[90m' + time + reset + '  ' + code + reset + '  ' + String(4 + count * 7 % 31).padStart(3) + 'ms  GET ' + path + '\r\n');
    timer = setTimeout(next, 90 + count * 97 % 330);
  };
  next();
  return () => clearTimeout(timer);
}

/** `name` is a host, or a host and one of its containers: web-01/edge. */
export function shell(name, size, write, exit) {
  const fs = volume(name);
  const label = name.split('/').pop();
  const history = [];
  let cwd = fs.home;
  let input = '';
  let cursor = 0;
  let position = 0;
  let stop;
  const prompt = () => green + fs.user + '@' + label + reset + ':' +
    blue + (label === name ? cwd.replace(fs.home, '~') : cwd) + reset + (fs.user === 'root' ? '# ' : '$ ');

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
      case 'hostname': return label;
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
      case 'grep': {
        const text = fs.get(fs.resolve(args[1] ?? '', cwd))?.content;
        if (text == null) return 'grep: choose a word and a text file from ls';
        return plain(text).split('\n').filter(item => item.includes(args[0])).join('\n');
      }
      case 'tail': return args.includes('-f') ? follow : plain(file?.content ?? '').trimEnd().split('\n').slice(-10).join('\n');
      case './deploy.sh':
      case 'deploy.sh':
        if (fs.get(cwd + '/deploy.sh')?.type !== 'file') return 'deploy.sh is in the home folder of the web servers';
        return deploy(name, plain(arg).replace(/[^\w.-]/g, '').slice(0, 20) || 'latest', size);
      case 'kitten':
      case 'icat': {
        if (line.includes('p95')) return chart(releases.get(name.split('/')[0])?.release ?? '2.14.1', size);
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
    commands.push({ name, line: input.trim() });
    if (commands.length > 200) commands.shift();
    input = '';
    cursor = 0;
    if (typeof result === 'function') {
      // A program that runs for a while. The prompt returns when it ends.
      let ended = false;
      const cancel = result(write, () => {
        ended = true;
        stop = undefined;
        write(prompt());
      });
      if (!ended) stop = cancel;
      return;
    }
    write((result ? result.replaceAll('\n', '\r\n') + '\r\n' : '') + prompt());
  }

  function redraw() {
    const back = input.length - cursor;
    write('\r\x1b[2K' + prompt() + input + (back ? '\x1b[' + back + 'D' : ''));
  }

  write(prompt());
  const type = text => {
    if (stop) {
      if (!text.includes('\x03')) return;
      stop();
      stop = undefined;
      write('^C\r\n');
    } else if (text === '\x1b[A' || text === '\x1b[B') {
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
    if (!stop) redraw();
  };
  return { type, dispose: () => stop?.() };
}
