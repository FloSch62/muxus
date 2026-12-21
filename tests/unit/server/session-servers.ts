import { generateKeyPairSync } from 'node:crypto';
import type net from 'node:net';
import { Server, type ServerConfig } from 'ssh2';

export const PASSWORD = 'secret';
export const PASSCODE = '1';

const HOST_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
}).privateKey;

function listen<T extends object>(server: Server, details: T): Promise<{ server: Server; port: number } & T> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: (server.address() as net.AddressInfo).port, ...details });
    });
  });
}

interface SessionCapture {
  env: Record<string, string>;
  exec?: string;
  ptyRequested: boolean;
  shellRequested: boolean;
  authMethods: string[];
}

/** sshd stand-in that records what the client requested on its session. */
export function startCapturingServer(
  config: Partial<ServerConfig> = {},
): Promise<{ server: Server; port: number; capture: SessionCapture }> {
  const capture: SessionCapture = { env: {}, ptyRequested: false, shellRequested: false, authMethods: [] };
  const server = new Server({ hostKeys: [HOST_KEY], ...config }, (conn) => {
    conn.on('error', () => undefined);
    conn.on('authentication', (authCtx) => {
      if (authCtx.method !== 'none') capture.authMethods.push(authCtx.method);
      if (authCtx.method === 'password' && authCtx.password === PASSWORD) authCtx.accept();
      else authCtx.reject(['password']);
    });
    conn.on('ready', () => {
      conn.on('session', (acceptSession) => {
        const session = acceptSession();
        session.on('env', (accept, _reject, info) => {
          capture.env[info.key] = info.val;
          accept?.();
        });
        session.on('pty', (acceptPty) => {
          capture.ptyRequested = true;
          acceptPty?.();
        });
        session.on('exec', (acceptExec, _rejectExec, info) => {
          capture.exec = info.command;
          const stream = acceptExec();
          stream.write('exec ok\n');
        });
        session.on('sftp', (_acceptSftp, rejectSftp) => rejectSftp?.());
        session.on('shell', (acceptShell) => {
          capture.shellRequested = true;
          acceptShell().write('shell ok\n');
        });
      });
    });
  });
  return listen(server, { capture });
}

interface KeyboardInteractiveCapture {
  authMethods: string[];
  answers: string[][];
}

export function startKeyboardInteractiveServer(
  prompts: Array<{ prompt: string; echo: boolean }>,
  expectedAnswers: string[],
): Promise<{
  server: Server;
  port: number;
  capture: KeyboardInteractiveCapture;
}> {
  const capture: KeyboardInteractiveCapture = { authMethods: [], answers: [] };
  const server = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    conn.on('error', () => undefined);
    conn.on('authentication', (authCtx) => {
      if (authCtx.method !== 'none') capture.authMethods.push(authCtx.method);
      if (authCtx.method !== 'keyboard-interactive') {
        authCtx.reject(['keyboard-interactive']);
        return;
      }
      authCtx.prompt(
        prompts,
        'TEST_NETWORK_DEVICE',
        (answers) => {
          capture.answers.push(answers);
          if (
            answers.length === expectedAnswers.length &&
            answers.every((answer, index) => answer === expectedAnswers[index])
          ) {
            authCtx.accept();
          } else {
            authCtx.reject(['keyboard-interactive']);
          }
        },
      );
    });
  });
  return listen(server, { capture });
}

export function startMultiRoundKeyboardInteractiveServer(): Promise<{
  server: Server;
  port: number;
  capture: KeyboardInteractiveCapture;
}> {
  const capture: KeyboardInteractiveCapture = { authMethods: [], answers: [] };
  const server = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    conn.on('error', () => undefined);
    conn.on('authentication', (authCtx) => {
      if (authCtx.method !== 'none') capture.authMethods.push(authCtx.method);
      if (authCtx.method !== 'keyboard-interactive') {
        authCtx.reject(['keyboard-interactive']);
        return;
      }
      authCtx.prompt(
        [{ prompt: 'Password: ', echo: false }],
        'PASSWORD_EXPIRED',
        (passwordAnswers) => {
          capture.answers.push(passwordAnswers);
          authCtx.prompt(
            [{ prompt: 'New password: ', echo: false }],
            'PASSWORD_EXPIRED',
            (replacementAnswers) => {
              capture.answers.push(replacementAnswers);
              if (
                passwordAnswers[0] === PASSWORD &&
                replacementAnswers[0] === 'replacement-password'
              ) {
                authCtx.accept();
              } else {
                authCtx.reject(['keyboard-interactive']);
              }
            },
          );
        },
      );
    });
  });
  return listen(server, { capture });
}

export function startKeyboardInteractiveFallbackServer(): Promise<{
  server: Server;
  port: number;
  capture: KeyboardInteractiveCapture;
}> {
  const capture: KeyboardInteractiveCapture = { authMethods: [], answers: [] };
  const server = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    conn.on('error', () => undefined);
    conn.on('authentication', (authCtx) => {
      if (authCtx.method !== 'none') capture.authMethods.push(authCtx.method);
      if (authCtx.method === 'keyboard-interactive') {
        authCtx.prompt(
          [{ prompt: 'Verification code: ', echo: false }],
          'SECOND_FACTOR',
          (answers) => {
            capture.answers.push(answers);
            authCtx.reject(['keyboard-interactive', 'password']);
          },
        );
      } else if (
        authCtx.method === 'password' &&
        authCtx.password === PASSWORD
      ) {
        authCtx.accept();
      } else {
        authCtx.reject(['keyboard-interactive', 'password']);
      }
    });
  });
  return listen(server, { capture });
}

/** Asks for a keyboard-interactive code first, then the password. */
export function startTwoFactorServer(): Promise<{ server: Server; port: number }> {
  const server = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    conn.on('error', () => undefined);
    let codeAccepted = false;
    conn.on('authentication', (authCtx) => {
      if (authCtx.method === 'keyboard-interactive' && !codeAccepted) {
        authCtx.prompt([{ prompt: 'Code: ', echo: true }], (answers) => {
          codeAccepted = answers[0] === PASSWORD;
          if (codeAccepted) authCtx.reject(['password'], true);
          else authCtx.reject(['keyboard-interactive']);
        });
      } else if (authCtx.method === 'password' && codeAccepted && authCtx.password === PASSWORD) {
        authCtx.accept();
      } else {
        authCtx.reject(codeAccepted ? ['password'] : ['keyboard-interactive']);
      }
    });
    conn.on('ready', () => {
      conn.on('session', (acceptSession) => {
        acceptSession().on('shell', (acceptShell) => acceptShell().write('shell ok\n'));
      });
    });
  });
  return listen(server, {});
}

/** Takes the password first and only then offers a keyboard-interactive passcode. */
export function startPasswordThenPasscodeServer(): Promise<{
  server: Server;
  port: number;
  authMethods: string[];
}> {
  const authMethods: string[] = [];
  const server = new Server({ hostKeys: [HOST_KEY] }, (conn) => {
    conn.on('error', () => undefined);
    let passwordAccepted = false;
    conn.on('authentication', (authCtx) => {
      if (authCtx.method !== 'none') authMethods.push(authCtx.method);
      if (!passwordAccepted) {
        passwordAccepted = authCtx.method === 'password' && authCtx.password === PASSWORD;
        if (passwordAccepted) authCtx.reject(['keyboard-interactive'], true);
        else authCtx.reject(['password']);
      } else if (authCtx.method === 'keyboard-interactive') {
        authCtx.prompt([{ prompt: 'Passcode or option (1-3): ', echo: true }], (answers) => {
          if (answers[0] === PASSCODE) authCtx.accept();
          else authCtx.reject(['keyboard-interactive']);
        });
      } else {
        authCtx.reject(['keyboard-interactive']);
      }
    });
    conn.on('ready', () => {
      conn.on('session', (acceptSession) => {
        acceptSession().on('shell', (acceptShell) => acceptShell().write('shell ok\n'));
      });
    });
  });
  return listen(server, { authMethods });
}
