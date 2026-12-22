//! An SFTP (version 3) client over any byte stream: a channel of an SSH connection, or the
//! standard streams of a program such as `ssh -s sftp`.
//!
//! Handles are kept as the bytes the server sent, never as text. Requests are answered by id,
//! so reads and writes of a transfer are sent ahead of their replies; a session that ends fails
//! everything still waiting on it at once.

use std::collections::{HashMap, VecDeque};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use napi::bindgen_prelude::*;
use napi::threadsafe_function::{ThreadsafeFunction, ThreadsafeFunctionCallMode};
use napi_derive::napi;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot, watch};

use crate::channel::lock;
use crate::client::EnvVar;
use crate::error::coded;

mod codec;
use codec::*;

/// Every server takes requests of this size; larger ones are a matter of negotiation.
const CHUNK: u32 = 32 * 1024;
/// Reads and writes of one transfer that may be waiting for their replies.
const PIPELINE: usize = 64;
/// Most that one `read` of a transfer hands to JavaScript.
const READ_BYTES: usize = 256 * 1024;
/// Replies are small except for file data and listings; this only bounds a confused peer.
const MAX_PACKET: usize = 32 * 1024 * 1024;
const POSIX_RENAME: &str = "posix-rename@openssh.com";
/// What only OpenSSH's own server announces, since version 8.7.
const EXPAND_PATH: &str = "expand-path@openssh.com";
/// Requests for the names of one folder kept out at once, where the server is known to take them in turn.
const MAX_LISTINGS: usize = 8;

type CloseFn = ThreadsafeFunction<(), (), (), Status, false, true>;

/// File attributes; a field the server did not send is absent.
#[napi(object)]
#[derive(Clone, Debug, Default)]
pub struct SftpAttrs {
    pub size: Option<f64>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
    /// Type and permission bits, as in `st_mode`.
    pub mode: Option<u32>,
    pub atime: Option<u32>,
    pub mtime: Option<u32>,
}

#[napi(object)]
pub struct SftpEntry {
    pub name: String,
    /// The server's `ls -l` line for the entry.
    pub longname: String,
    pub attrs: SftpAttrs,
}

fn session_ended() -> Error {
    coded("SFTP_CLOSED", "The SFTP session has ended.")
}

fn unexpected() -> Error {
    coded(
        "SFTP_PROTOCOL",
        "the server answered with a reply that does not fit the request",
    )
}

impl Reply {
    fn into_status(self) -> Result<()> {
        match self {
            Reply::Status {
                code: STATUS_OK, ..
            } => Ok(()),
            Reply::Status { code, message } => Err(status_error(code, &message)),
            _ => Err(unexpected()),
        }
    }
}

type Pending = Mutex<Option<HashMap<u32, oneshot::Sender<Reply>>>>;

pub(crate) struct SftpCore {
    outgoing: mpsc::UnboundedSender<Vec<u8>>,
    /// `None` once the session has ended: nothing can be asked any more.
    pending: Arc<Pending>,
    next_id: AtomicU32,
    extensions: Vec<String>,
    closed: Arc<watch::Sender<bool>>,
    /// The program whose standard streams carry the session, ended with it.
    child: Mutex<Option<tokio::process::Child>>,
}

impl SftpCore {
    /// Send a request and return the slot its reply lands in.
    fn send(&self, kind: u8, body: impl FnOnce(&mut Vec<u8>)) -> Result<oneshot::Receiver<Reply>> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let mut packet = vec![0u8; 4];
        packet.push(kind);
        put_u32(&mut packet, id);
        body(&mut packet);
        let length = (packet.len() - 4) as u32;
        packet[..4].copy_from_slice(&length.to_be_bytes());
        let (tx, rx) = oneshot::channel();
        match lock(&self.pending).as_mut() {
            Some(pending) => pending.insert(id, tx),
            None => return Err(session_ended()),
        };
        self.outgoing.send(packet).map_err(|_| session_ended())?;
        Ok(rx)
    }

    async fn request(&self, kind: u8, body: impl FnOnce(&mut Vec<u8>)) -> Result<Reply> {
        self.send(kind, body)?.await.map_err(|_| session_ended())
    }

    /// A request answered by a status alone.
    async fn command(&self, kind: u8, body: impl FnOnce(&mut Vec<u8>)) -> Result<()> {
        self.request(kind, body).await?.into_status()
    }

    async fn attrs(&self, kind: u8, target: &[u8]) -> Result<SftpAttrs> {
        match self.request(kind, |out| put_string(out, target)).await? {
            Reply::Attrs(attrs) => Ok(attrs),
            Reply::Status { code, message } => Err(status_error(code, &message)),
            _ => Err(unexpected()),
        }
    }

    async fn handle(&self, kind: u8, body: impl FnOnce(&mut Vec<u8>)) -> Result<Vec<u8>> {
        match self.request(kind, body).await? {
            Reply::Handle(handle) => Ok(handle),
            Reply::Status { code, message } => Err(status_error(code, &message)),
            _ => Err(unexpected()),
        }
    }

    async fn first_name(&self, kind: u8, path: &str) -> Result<String> {
        match self
            .request(kind, |out| put_string(out, path.as_bytes()))
            .await?
        {
            Reply::Name(entries) => entries
                .into_iter()
                .next()
                .map(|entry| entry.name)
                .ok_or_else(unexpected),
            Reply::Status { code, message } => Err(status_error(code, &message)),
            _ => Err(unexpected()),
        }
    }

    async fn set_attrs(&self, kind: u8, target: &[u8], attrs: Option<&SftpAttrs>) -> Result<()> {
        self.command(kind, |out| {
            put_string(out, target);
            put_attrs(out, attrs);
        })
        .await
    }

    fn shut(&self) {
        self.closed.send_replace(true);
        lock(&self.pending).take();
        if let Some(mut child) = lock(&self.child).take() {
            let _ = child.start_kill();
        }
    }
}

impl Drop for SftpCore {
    fn drop(&mut self) {
        self.shut();
    }
}

async fn read_packet<R: AsyncRead + Unpin>(stream: &mut R) -> std::io::Result<Vec<u8>> {
    let mut length = [0u8; 4];
    stream.read_exact(&mut length).await?;
    let length = u32::from_be_bytes(length) as usize;
    if length == 0 || length > MAX_PACKET {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "bad SFTP packet length",
        ));
    }
    let mut packet = vec![0u8; length];
    stream.read_exact(&mut packet).await?;
    Ok(packet)
}

/// An SFTP session.
#[napi]
pub struct SftpSession {
    core: Arc<SftpCore>,
}

impl SftpSession {
    /// Greet the server over `stream` and start serving requests.
    pub(crate) async fn start<S>(
        stream: S,
        child: Option<tokio::process::Child>,
    ) -> Result<SftpSession>
    where
        S: AsyncRead + AsyncWrite + Send + 'static,
    {
        let (mut read, mut write) = tokio::io::split(stream);
        let mut init = Vec::new();
        put_u32(&mut init, 5);
        init.push(INIT);
        put_u32(&mut init, 3);
        let ended = |_| coded("SFTP_CLOSED", "The SFTP session ended before it was ready.");
        write.write_all(&init).await.map_err(ended)?;
        write.flush().await.map_err(ended)?;
        let greeting = read_packet(&mut read).await.map_err(ended)?;
        let mut reader = Reader {
            rest: greeting.get(1..).unwrap_or_default(),
        };
        if greeting.first() != Some(&VERSION) || reader.u32().is_none_or(|version| version < 3) {
            return Err(coded(
                "SFTP_PROTOCOL",
                "the server speaks no SFTP version 3",
            ));
        }
        let mut extensions = Vec::new();
        while let Some(name) = reader.text() {
            reader.string();
            extensions.push(name);
        }

        let (outgoing, mut queue) = mpsc::unbounded_channel::<Vec<u8>>();
        let pending: Arc<Pending> = Arc::new(Mutex::new(Some(HashMap::new())));
        let closed = Arc::new(watch::channel(false).0);
        tokio::spawn(async move {
            while let Some(packet) = queue.recv().await {
                if write.write_all(&packet).await.is_err() || write.flush().await.is_err() {
                    break;
                }
            }
            let _ = write.shutdown().await;
        });
        let replies = pending.clone();
        let ended = closed.clone();
        tokio::spawn(async move {
            while let Ok(packet) = read_packet(&mut read).await {
                let Some((&kind, rest)) = packet.split_first() else {
                    break;
                };
                let Some(id) = rest
                    .get(..4)
                    .map(|id| u32::from_be_bytes([id[0], id[1], id[2], id[3]]))
                else {
                    break;
                };
                let Some(reply) = parse_reply(kind, &rest[4..]) else {
                    break;
                };
                let waiter = lock(&replies)
                    .as_mut()
                    .and_then(|pending| pending.remove(&id));
                if let Some(waiter) = waiter {
                    let _ = waiter.send(reply);
                }
            }
            // Dropping the waiters fails every request still out.
            lock(&replies).take();
            ended.send_replace(true);
        });
        Ok(SftpSession {
            core: Arc::new(SftpCore {
                outgoing,
                pending,
                next_id: AtomicU32::new(1),
                extensions,
                closed,
                child: Mutex::new(child),
            }),
        })
    }
}

#[napi]
impl SftpSession {
    #[napi(getter)]
    pub fn closed(&self) -> bool {
        *self.core.closed.borrow()
    }

    /// Whether the server announced an extension, such as `posix-rename@openssh.com`.
    #[napi]
    pub fn has_extension(&self, name: String) -> bool {
        self.core.extensions.contains(&name)
    }

    /// End the session, and the program that carries it when there is one.
    #[napi]
    pub fn close(&self) {
        self.core.shut();
        // An empty write wakes the writer task, which then finds its queue closed.
        let _ = self.core.outgoing.send(Vec::new());
    }

    /// Call `listener` once when the session ends.
    #[napi(ts_args_type = "listener: () => void")]
    pub fn on_close(&self, listener: CloseFn) {
        let mut closed = self.core.closed.subscribe();
        crate::rt::spawn(async move {
            let _ = closed.wait_for(|closed| *closed).await;
            listener.call((), ThreadsafeFunctionCallMode::NonBlocking);
        });
    }

    #[napi]
    pub async fn realpath(&self, path: String) -> Result<String> {
        self.core.first_name(REALPATH, &path).await
    }

    #[napi]
    pub async fn readlink(&self, path: String) -> Result<String> {
        self.core.first_name(READLINK, &path).await
    }

    #[napi]
    pub async fn stat(&self, path: String) -> Result<SftpAttrs> {
        self.core.attrs(STAT, path.as_bytes()).await
    }

    #[napi]
    pub async fn lstat(&self, path: String) -> Result<SftpAttrs> {
        self.core.attrs(LSTAT, path.as_bytes()).await
    }

    #[napi]
    pub async fn fstat(&self, handle: Buffer) -> Result<SftpAttrs> {
        self.core.attrs(FSTAT, &handle).await
    }

    #[napi]
    pub async fn setstat(&self, path: String, attrs: SftpAttrs) -> Result<()> {
        self.core
            .set_attrs(SETSTAT, path.as_bytes(), Some(&attrs))
            .await
    }

    #[napi]
    pub async fn fsetstat(&self, handle: Buffer, attrs: SftpAttrs) -> Result<()> {
        self.core.set_attrs(FSETSTAT, &handle, Some(&attrs)).await
    }

    /// Open a file. `flags` are the protocol's: 1 read, 2 write, 4 append, 8 create,
    /// 16 truncate, 32 exclusive.
    #[napi]
    pub async fn open(&self, path: String, flags: u32, attrs: Option<SftpAttrs>) -> Result<Buffer> {
        self.core
            .handle(OPEN, |out| {
                put_string(out, path.as_bytes());
                put_u32(out, flags);
                put_attrs(out, attrs.as_ref());
            })
            .await
            .map(Buffer::from)
    }

    #[napi]
    pub async fn close_handle(&self, handle: Buffer) -> Result<()> {
        self.core
            .command(CLOSE, |out| put_string(out, &handle))
            .await
    }

    /// Up to `length` bytes at `offset`, or null at the end of the file.
    #[napi]
    pub async fn read(&self, handle: Buffer, offset: f64, length: u32) -> Result<Option<Buffer>> {
        let reply = self
            .core
            .request(READ, |out| {
                put_string(out, &handle);
                put_u64(out, offset as u64);
                put_u32(out, length.min(CHUNK));
            })
            .await?;
        match reply {
            Reply::Data(data) => Ok(Some(Buffer::from(data))),
            Reply::Status {
                code: STATUS_EOF, ..
            } => Ok(None),
            Reply::Status { code, message } => Err(status_error(code, &message)),
            _ => Err(unexpected()),
        }
    }

    #[napi]
    pub async fn mkdir(&self, path: String, attrs: Option<SftpAttrs>) -> Result<()> {
        self.core
            .set_attrs(MKDIR, path.as_bytes(), attrs.as_ref())
            .await
    }

    #[napi]
    pub async fn rmdir(&self, path: String) -> Result<()> {
        self.core
            .command(RMDIR, |out| put_string(out, path.as_bytes()))
            .await
    }

    #[napi]
    pub async fn remove(&self, path: String) -> Result<()> {
        self.core
            .command(REMOVE, |out| put_string(out, path.as_bytes()))
            .await
    }

    /// The protocol's own rename, which most servers refuse onto an existing name.
    #[napi]
    pub async fn rename(&self, from: String, to: String) -> Result<()> {
        self.core
            .command(RENAME, |out| {
                put_string(out, from.as_bytes());
                put_string(out, to.as_bytes());
            })
            .await
    }

    /// OpenSSH's atomic rename over an existing name. Fails with `SFTP_UNSUPPORTED` on a server
    /// that did not announce it.
    #[napi]
    pub async fn posix_rename(&self, from: String, to: String) -> Result<()> {
        if !self.core.extensions.iter().any(|name| name == POSIX_RENAME) {
            return Err(coded(
                "SFTP_UNSUPPORTED",
                "Server does not support this extended request",
            ));
        }
        self.core
            .command(EXTENDED, |out| {
                put_string(out, POSIX_RENAME.as_bytes());
                put_string(out, from.as_bytes());
                put_string(out, to.as_bytes());
            })
            .await
    }

    /// Every entry of a directory, `.` and `..` included when the server lists them.
    #[napi]
    pub async fn readdir(&self, path: String) -> Result<Vec<SftpEntry>> {
        let core = &self.core;
        let handle = core
            .handle(OPENDIR, |out| put_string(out, path.as_bytes()))
            .await?;
        // OpenSSH takes its requests one after the other, so the next names can be asked for ahead
        // of the last ones. Another server may handle two at once, and list the same names twice.
        let ahead = core.extensions.iter().any(|name| name == EXPAND_PATH);
        let mut entries = Vec::new();
        let listing = async {
            let mut waiting = VecDeque::new();
            // Most folders fit one reply, and the second says so; a long one is worth more.
            let mut depth = if ahead { 2 } else { 1 };
            loop {
                while waiting.len() < depth {
                    waiting.push_back(core.send(READDIR, |out| put_string(out, &handle))?);
                }
                let reply = waiting.pop_front().ok_or_else(unexpected)?;
                match reply.await.map_err(|_| session_ended())? {
                    Reply::Name(mut batch) => entries.append(&mut batch),
                    Reply::Status {
                        code: STATUS_EOF, ..
                    } => return Ok(()),
                    Reply::Status { code, message } => return Err(status_error(code, &message)),
                    _ => return Err(unexpected()),
                }
                if ahead {
                    depth = (depth * 2).min(MAX_LISTINGS);
                }
            }
        }
        .await;
        let close = |out: &mut Vec<u8>| put_string(out, &handle);
        if ahead {
            // Whatever is asked for next comes after this anyway.
            let _ = core.send(CLOSE, close);
        } else {
            // Next the folder may be deleted, which another server could refuse while it is open.
            let _ = core.command(CLOSE, close).await;
        }
        listing.map(|()| entries)
    }

    /// Read an open file from `start` on, with the reads sent ahead of their replies.
    #[napi]
    pub fn reader(&self, handle: Buffer, start: f64) -> SftpReader {
        SftpReader {
            state: tokio::sync::Mutex::new(ReadState {
                core: self.core.clone(),
                handle: handle.to_vec(),
                next: start as u64,
                waiting: VecDeque::new(),
                depth: 2,
                ended: false,
            }),
        }
    }

    /// Write an open file from `start` on, with the writes sent ahead of their replies.
    #[napi]
    pub fn writer(&self, handle: Buffer, start: f64) -> SftpWriter {
        SftpWriter {
            state: tokio::sync::Mutex::new(WriteState {
                core: self.core.clone(),
                handle: handle.to_vec(),
                next: start as u64,
                waiting: VecDeque::new(),
            }),
        }
    }
}

struct PendingRead {
    offset: u64,
    length: u32,
    reply: oneshot::Receiver<Reply>,
}

struct ReadState {
    core: Arc<SftpCore>,
    handle: Vec<u8>,
    next: u64,
    waiting: VecDeque<PendingRead>,
    /// Reads kept out at once; grows as the file turns out to be long.
    depth: usize,
    ended: bool,
}

impl ReadState {
    fn ask(&self, offset: u64, length: u32) -> Result<PendingRead> {
        let reply = self.core.send(READ, |out| {
            put_string(out, &self.handle);
            put_u64(out, offset);
            put_u32(out, length);
        })?;
        Ok(PendingRead {
            offset,
            length,
            reply,
        })
    }

    /// Take the reply of the oldest read into `out`. `false` at the end of the file.
    fn take(&mut self, read: &PendingRead, reply: Reply, out: &mut Vec<u8>) -> Result<bool> {
        match reply {
            Reply::Data(data) => {
                // A server may answer with less than was asked; the rest is asked for again,
                // ahead of the reads already out, so the bytes stay in order.
                if (data.len() as u32) < read.length && !data.is_empty() {
                    let got = data.len() as u32;
                    let rest = self.ask(read.offset + got as u64, read.length - got)?;
                    self.waiting.push_front(rest);
                }
                out.extend_from_slice(&data);
                Ok(true)
            }
            Reply::Status {
                code: STATUS_EOF, ..
            } => Ok(false),
            Reply::Status { code, message } => Err(status_error(code, &message)),
            _ => Err(unexpected()),
        }
    }
}

/// A sequential read of one file.
#[napi]
pub struct SftpReader {
    state: tokio::sync::Mutex<ReadState>,
}

#[napi]
impl SftpReader {
    /// The next bytes of the file, or null at its end.
    #[napi]
    pub async fn read(&self) -> Result<Option<Buffer>> {
        let mut state = self.state.lock().await;
        if state.ended {
            return Ok(None);
        }
        while state.waiting.len() < state.depth {
            let read = state.ask(state.next, CHUNK)?;
            state.next += CHUNK as u64;
            state.waiting.push_back(read);
        }
        // A short file is over after a read or two; only a long one is worth reading far ahead.
        state.depth = (state.depth * 2).min(PIPELINE);
        let mut out = Vec::new();
        // Wait for the oldest read, then take along whatever has been answered since.
        let mut first = true;
        while let Some(mut read) = state.waiting.pop_front() {
            let reply = if first {
                (&mut read.reply).await.map_err(|_| session_ended())?
            } else {
                match read.reply.try_recv() {
                    Ok(reply) => reply,
                    Err(oneshot::error::TryRecvError::Empty) => {
                        state.waiting.push_front(read);
                        break;
                    }
                    Err(oneshot::error::TryRecvError::Closed) => return Err(session_ended()),
                }
            };
            first = false;
            if !state.take(&read, reply, &mut out)? {
                state.ended = true;
                state.waiting.clear();
                break;
            }
            if out.len() >= READ_BYTES {
                break;
            }
        }
        if out.is_empty() {
            return Ok(None);
        }
        Ok(Some(Buffer::from(out)))
    }
}

struct WriteState {
    core: Arc<SftpCore>,
    handle: Vec<u8>,
    next: u64,
    waiting: VecDeque<oneshot::Receiver<Reply>>,
}

impl WriteState {
    async fn settle_oldest(&mut self) -> Result<()> {
        let Some(reply) = self.waiting.pop_front() else {
            return Ok(());
        };
        reply.await.map_err(|_| session_ended())?.into_status()
    }
}

/// A sequential write of one file.
#[napi]
pub struct SftpWriter {
    state: tokio::sync::Mutex<WriteState>,
}

#[napi]
impl SftpWriter {
    /// Send the next bytes of the file. Settles once they are on their way; a write the server
    /// refused fails a later `write` or `finish`.
    #[napi]
    pub async fn write(&self, data: Buffer) -> Result<()> {
        let mut state = self.state.lock().await;
        for chunk in data.chunks(CHUNK as usize) {
            while state.waiting.len() >= PIPELINE {
                state.settle_oldest().await?;
            }
            let offset = state.next;
            let reply = state.core.send(WRITE, |out| {
                put_string(out, &state.handle);
                put_u64(out, offset);
                put_string(out, chunk);
            })?;
            state.next += chunk.len() as u64;
            state.waiting.push_back(reply);
        }
        Ok(())
    }

    /// Wait until the server has taken everything written.
    #[napi]
    pub async fn finish(&self) -> Result<()> {
        let mut state = self.state.lock().await;
        let mut failure = None;
        while !state.waiting.is_empty() {
            if let Err(err) = state.settle_oldest().await {
                failure.get_or_insert(err);
            }
        }
        failure.map_or(Ok(()), Err)
    }
}

/// Run a program and speak SFTP over its standard streams, as `ssh -s host sftp` offers.
/// `env` is the program's whole environment. The program is ended with the session; when it
/// ends before the session is ready, what it said on stderr is the error.
#[napi]
pub async fn spawn_sftp(
    file: String,
    args: Vec<String>,
    env: Vec<EnvVar>,
    start_timeout_ms: u32,
) -> Result<SftpSession> {
    let mut command = tokio::process::Command::new(&file);
    command
        .args(&args)
        .env_clear()
        .envs(env.iter().map(|var| (&var.name, &var.value)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command
        .spawn()
        .map_err(|err| coded(crate::error::io_code(&err), err.to_string()))?;
    let missing = || coded("EIO", "the program has no standard streams");
    let stdin = child.stdin.take().ok_or_else(missing)?;
    let stdout = child.stdout.take().ok_or_else(missing)?;
    let complaints = Arc::new(Mutex::new(String::new()));
    if let Some(mut stderr) = child.stderr.take() {
        let complaints = complaints.clone();
        tokio::spawn(async move {
            let mut buffer = [0u8; 1024];
            while let Ok(read) = stderr.read(&mut buffer).await {
                if read == 0 {
                    break;
                }
                let mut text = lock(&complaints);
                text.push_str(&String::from_utf8_lossy(&buffer[..read]));
                if text.len() > 2048 {
                    let cut = (text.len() - 2048..text.len())
                        .find(|index| text.is_char_boundary(*index))
                        .unwrap_or(text.len());
                    text.drain(..cut);
                }
            }
        });
    }
    let start = SftpSession::start(tokio::io::join(stdout, stdin), Some(child));
    let started = if start_timeout_ms == 0 {
        start.await
    } else {
        match tokio::time::timeout(Duration::from_millis(start_timeout_ms as u64), start).await {
            Ok(result) => result,
            Err(_) => Err(coded(
                "ETIMEDOUT",
                "The SFTP session did not start in time.",
            )),
        }
    };
    started.map_err(|err| {
        // The program's last words are still on their way when its stream has just ended.
        let said = lock(&complaints).trim().to_string();
        if said.is_empty() {
            err
        } else {
            coded("SFTP_CLOSED", said)
        }
    })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicBool;

    use super::*;

    /// A server that answers every read with at most `limit` bytes of a known file.
    async fn serve_short_reads(mut stream: tokio::io::DuplexStream, file: Vec<u8>, limit: usize) {
        let _ = read_packet(&mut stream).await;
        let mut version = Vec::new();
        put_u32(&mut version, 5);
        version.push(VERSION);
        put_u32(&mut version, 3);
        stream.write_all(&version).await.unwrap();
        while let Ok(packet) = read_packet(&mut stream).await {
            let mut reader = Reader { rest: &packet[1..] };
            let id = reader.u32().unwrap();
            reader.string().unwrap();
            let offset = reader.u64().unwrap() as usize;
            let length = reader.u32().unwrap() as usize;
            let mut reply = vec![0u8; 4];
            if offset >= file.len() {
                reply.push(STATUS);
                put_u32(&mut reply, id);
                put_u32(&mut reply, STATUS_EOF);
            } else {
                let end = file.len().min(offset + length.min(limit));
                reply.push(DATA);
                put_u32(&mut reply, id);
                put_string(&mut reply, &file[offset..end]);
            }
            let length = (reply.len() - 4) as u32;
            reply[..4].copy_from_slice(&length.to_be_bytes());
            stream.write_all(&reply).await.unwrap();
        }
    }

    #[tokio::test]
    async fn short_reads_are_filled_in_and_stay_in_order() {
        let file: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        let (client, server) = tokio::io::duplex(64 * 1024);
        tokio::spawn(serve_short_reads(server, file.clone(), 10_000));
        let session = SftpSession::start(client, None).await.unwrap();
        let reader = session.reader(Buffer::from(vec![1u8, 0xff, 0x80]), 0.0);
        let mut got = Vec::new();
        while let Some(chunk) = reader.read().await.unwrap() {
            got.extend_from_slice(&chunk);
        }
        assert_eq!(got.len(), file.len());
        assert!(got == file);
    }

    /// List a folder of twenty names from a server that announces `extension` and puts one name in
    /// each reply. Returns the names, how many requests for more of them waited at once, and
    /// whether the server had closed the folder by then.
    async fn listed(extension: &str) -> (Vec<String>, usize, bool) {
        const HANDLE: u8 = 102;
        const NAME: u8 = 104;
        const NAMES: usize = 20;
        let (client, mut stream) = tokio::io::duplex(64 * 1024);
        let extension = extension.to_owned();
        let closed = Arc::new(AtomicBool::new(false));
        let closing = closed.clone();
        let server = tokio::spawn(async move {
            async fn answer(stream: &mut tokio::io::DuplexStream, kind: u8, body: &[u8]) {
                let mut packet = Vec::new();
                put_u32(&mut packet, body.len() as u32 + 1);
                packet.push(kind);
                packet.extend_from_slice(body);
                stream.write_all(&packet).await.unwrap();
            }
            let _ = read_packet(&mut stream).await;
            let mut greeting = Vec::new();
            put_u32(&mut greeting, 3);
            put_string(&mut greeting, extension.as_bytes());
            put_string(&mut greeting, b"1");
            answer(&mut stream, VERSION, &greeting).await;
            let mut waiting = VecDeque::new();
            let (mut listed, mut most) = (0, 0);
            let quiet = Duration::from_millis(20);
            loop {
                // Answer once nothing more comes in.
                let request = tokio::time::timeout(quiet, read_packet(&mut stream)).await;
                let mut reply = Vec::new();
                let Ok(packet) = request else {
                    let Some(id) = waiting.pop_front() else {
                        continue;
                    };
                    put_u32(&mut reply, id);
                    if listed == NAMES {
                        put_u32(&mut reply, STATUS_EOF);
                        answer(&mut stream, STATUS, &reply).await;
                    } else {
                        put_u32(&mut reply, 1);
                        put_string(&mut reply, format!("file-{listed}").as_bytes());
                        put_string(&mut reply, b"");
                        put_attrs(&mut reply, None);
                        answer(&mut stream, NAME, &reply).await;
                        listed += 1;
                    }
                    continue;
                };
                let packet = packet.unwrap();
                let id = Reader { rest: &packet[1..] }.u32().unwrap();
                match packet[0] {
                    OPENDIR => {
                        put_u32(&mut reply, id);
                        put_string(&mut reply, b"folder");
                        answer(&mut stream, HANDLE, &reply).await;
                    }
                    READDIR => {
                        waiting.push_back(id);
                        most = most.max(waiting.len());
                    }
                    kind => {
                        assert_eq!(kind, CLOSE);
                        tokio::time::sleep(quiet).await;
                        closing.store(true, Ordering::Relaxed);
                        put_u32(&mut reply, id);
                        put_u32(&mut reply, STATUS_OK);
                        answer(&mut stream, STATUS, &reply).await;
                        return most;
                    }
                }
            }
        });
        let session = SftpSession::start(client, None).await.unwrap();
        let entries = session.readdir("/srv".into()).await.unwrap();
        let was_closed = closed.load(Ordering::Relaxed);
        let names = entries.into_iter().map(|entry| entry.name).collect();
        (names, server.await.unwrap(), was_closed)
    }

    #[tokio::test]
    async fn a_listing_runs_ahead_only_where_the_server_takes_requests_in_turn() {
        let names: Vec<String> = (0..20).map(|index| format!("file-{index}")).collect();
        let in_turn = listed(EXPAND_PATH).await;
        assert_eq!(in_turn, (names.clone(), MAX_LISTINGS, false));
        assert_eq!(listed(POSIX_RENAME).await, (names, 1, true));
    }

    #[tokio::test]
    async fn a_session_that_ends_fails_what_was_waiting_on_it() {
        let (client, mut server) = tokio::io::duplex(64 * 1024);
        let greeter = tokio::spawn(async move {
            let _ = read_packet(&mut server).await;
            let mut version = Vec::new();
            put_u32(&mut version, 5);
            version.push(VERSION);
            put_u32(&mut version, 3);
            server.write_all(&version).await.unwrap();
            let _ = read_packet(&mut server).await;
            // Leaves without answering.
        });
        let session = SftpSession::start(client, None).await.unwrap();
        let err = session.stat("/etc/hosts".into()).await.unwrap_err();
        assert!(err.reason.starts_with("[SFTP_CLOSED]"), "{}", err.reason);
        greeter.await.unwrap();
        let err = session.stat("/etc/hosts".into()).await.unwrap_err();
        assert!(err.reason.starts_with("[SFTP_CLOSED]"), "{}", err.reason);
    }
}
