// A stand-in for srpls: speaks just enough LSP over stdio for the service
// tests. A file containing PANIC makes it crash the way a Go program does.
let input = Buffer.alloc(0);

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }), 'utf8');
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

const notify = (method, params) => send({ method, params });

function check(uri, text) {
  if (text.includes('PANIC')) {
    process.stderr.write('2026/12/13 12:00:00 INFO loading models\npanic: runtime error: index out of range [3] with length 3\n\ngoroutine 1 [running]:\n/src/yang/load.go:42\n');
    process.exit(2);
  }
  notify('srpls/formatDetected', { uri, format: 'brace' });
  notify('srpls/versionDetected', { uri, version: '25.10.R1', platform: '', format: 'brace', modelsLoaded: true });
  const diagnostics = [...text.matchAll(/bogus/g)].map((match) => {
    const before = text.slice(0, match.index);
    const line = before.split('\n').length - 1;
    const character = match.index - (before.lastIndexOf('\n') + 1);
    return {
      range: { start: { line, character }, end: { line, character: character + 5 } },
      severity: 1,
      source: 'srpls',
      message: "Unknown path element 'bogus'",
    };
  });
  notify('textDocument/publishDiagnostics', { uri, diagnostics });
}

const documents = new Map();

function handle(message) {
  const { id, method, params } = message;
  switch (method) {
    case 'initialize':
      send({
        id,
        result: {
          capabilities: { semanticTokensProvider: { legend: { tokenTypes: ['keyword', 'property'], tokenModifiers: [] }, full: true } },
          serverInfo: { name: 'fake-srpls' },
        },
      });
      return;
    case 'textDocument/didOpen':
      documents.set(params.textDocument.uri, params.textDocument.text);
      check(params.textDocument.uri, params.textDocument.text);
      return;
    case 'textDocument/didChange':
      documents.set(params.textDocument.uri, params.contentChanges[0].text);
      check(params.textDocument.uri, params.contentChanges[0].text);
      return;
    case 'textDocument/didClose':
      documents.delete(params.textDocument.uri);
      return;
    case 'textDocument/completion':
      send({ id, result: { isIncomplete: false, items: [{ label: 'admin-state', kind: 10 }, { label: 'description', kind: 10 }] } });
      return;
    case 'workspace/executeCommand':
      if (params.command === 'srpls.knownPlatforms') send({ id, result: ['7220-IXR-D3L'] });
      else if (params.command === 'srpls.setVersion') send({ id, result: `# version=${params.arguments[1]}\n${documents.get(params.arguments[0]) ?? ''}` });
      else send({ id, result: { command: params.command, arguments: params.arguments } });
      return;
    case 'shutdown':
      send({ id, result: null });
      return;
    case 'exit':
      process.exit(0);
      return;
    default:
      if (id !== undefined) send({ id, result: null });
  }
}

process.stdin.on('data', (chunk) => {
  input = Buffer.concat([input, chunk]);
  for (;;) {
    const end = input.indexOf('\r\n\r\n');
    if (end === -1) return;
    const length = Number(/Content-Length: (\d+)/i.exec(input.subarray(0, end).toString('ascii'))?.[1]);
    if (input.length < end + 4 + length) return;
    const body = input.subarray(end + 4, end + 4 + length).toString('utf8');
    input = input.subarray(end + 4 + length);
    handle(JSON.parse(body));
  }
});
