//! Events and server-initiated channels for a single SSH transport.

use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use napi::bindgen_prelude::Buffer;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use russh::client::{DisconnectReason, Msg, Session};
use russh::keys::PublicKeyOrCertificate;
use russh::keys::agent::AgentSessionBinding;
use russh::keys::agent::client::AgentClient;
use russh::{Channel, ChannelOpenFailure};

use super::{ClientEvent, Handshake, IncomingChannel, Shared};
use crate::channel::{lock, tunnel};
use crate::error::io_code;
use crate::stream::{BoxedStream, connect_local, connect_tcp};

/// How long a forwarded agent gets to answer `session-bind@openssh.com`.
const AGENT_BIND_TIMEOUT: Duration = Duration::from_secs(5);

pub(crate) struct ClientHandler {
    pub(super) shared: Arc<Shared>,
}

impl Drop for ClientHandler {
    fn drop(&mut self) {
        // The session task owns the handler, so this runs exactly when the session ends.
        self.shared.finish();
    }
}

impl russh::client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn auth_banner(
        &mut self,
        banner: &str,
        _session: &mut Session,
    ) -> std::result::Result<(), Self::Error> {
        self.shared.emit(ClientEvent {
            message: Some(banner.to_string()),
            ..ClientEvent::new("banner")
        });
        Ok(())
    }

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        let blob = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.to_bytes()?,
            // No certificate host key algorithm is offered, so none can be chosen.
            PublicKeyOrCertificate::Certificate(_) => return Ok(false),
        };
        if let Some(accepted) = lock(&self.shared.accepted_key).as_ref() {
            // A later key exchange must present the key that was accepted at the start.
            return Ok(accepted == &blob);
        }
        let Some(callbacks) = self.shared.callbacks() else {
            return Ok(false);
        };
        let verdict = match callbacks
            .host_key
            .call_async_catch(Buffer::from(blob.clone()))
            .await
        {
            Ok(promise) => promise.await.unwrap_or(false),
            Err(_) => false,
        };
        if verdict {
            *lock(&self.shared.accepted_key) = Some(blob);
        }
        Ok(verdict)
    }

    async fn kex_done(
        &mut self,
        _shared_secret: Option<&[u8]>,
        names: &russh::Names,
        session: &mut Session,
    ) -> std::result::Result<(), Self::Error> {
        let identification = String::from_utf8_lossy(session.remote_sshid()).into_owned();
        // "SSH-2.0-OpenSSH_9.6p1 Ubuntu" names the software after the second dash.
        let server_software = identification
            .splitn(3, '-')
            .nth(2)
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        *lock(&self.shared.handshake) = Some(Handshake {
            server_software,
            kex: Some(names.kex.as_ref().to_string()),
            cipher: Some(names.client_cipher.as_ref().to_string()),
            compression: Some(
                match names.client_compression {
                    russh::compression::Compression::None => "none",
                    russh::compression::Compression::Zlib => "zlib",
                    russh::compression::Compression::ZlibOpenSSH => "zlib@openssh.com",
                }
                .to_string(),
            ),
        });
        Ok(())
    }

    async fn server_channel_open_x11(
        &mut self,
        channel: Channel<Msg>,
        originator_address: &str,
        originator_port: u32,
        reply: russh::client::ChannelOpenHandle,
        _session: &mut Session,
    ) -> std::result::Result<(), Self::Error> {
        let handler = lock(&self.shared.x11).clone();
        match handler {
            // The answer comes from JavaScript, which first has to reach the local X server.
            Some(handler) => {
                handler.call(
                    IncomingChannel {
                        pending: Mutex::new(Some((channel, reply))),
                        origin_address: originator_address.to_string(),
                        origin_port: originator_port,
                    },
                    ThreadsafeFunctionCallMode::NonBlocking,
                );
            }
            None => {
                reply
                    .reject(ChannelOpenFailure::AdministrativelyProhibited)
                    .await
            }
        }
        Ok(())
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: russh::client::ChannelOpenHandle,
        _session: &mut Session,
    ) -> std::result::Result<(), Self::Error> {
        let target = lock(&self.shared.remote_forwards)
            .get(&connected_port)
            .cloned();
        let Some((host, port)) = target else {
            reply
                .reject(ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        };
        // Connecting must not hold up the session, which carries every other channel.
        tokio::spawn(async move {
            match connect_tcp(&host, port).await {
                Ok(socket) => {
                    reply.accept().await;
                    tunnel(channel, socket, None).await;
                }
                Err(_) => reply.reject(ChannelOpenFailure::ConnectFailed).await,
            }
        });
        Ok(())
    }

    async fn server_channel_open_agent_forward(
        &mut self,
        channel: Channel<Msg>,
        reply: russh::client::ChannelOpenHandle,
        _session: &mut Session,
    ) -> std::result::Result<(), Self::Error> {
        let Some(forward) = &self.shared.agent_forward else {
            reply
                .reject(ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        };
        let (endpoint, binding) = (forward.endpoint.clone(), forward.binding.get().cloned());
        tokio::spawn(async move {
            match connect_agent(|| connect_local(&endpoint), binding.as_ref()).await {
                Ok(agent) => {
                    reply.accept().await;
                    tunnel(channel, agent, None).await;
                }
                Err(_) => reply.reject(ChannelOpenFailure::ConnectFailed).await,
            }
        });
        Ok(())
    }

    async fn disconnected(
        &mut self,
        reason: DisconnectReason<Self::Error>,
    ) -> std::result::Result<(), Self::Error> {
        match reason {
            DisconnectReason::ReceivedDisconnect(info) => {
                self.shared.set_close_reason(info.message);
                Ok(())
            }
            DisconnectReason::Error(err) => {
                self.shared.set_close_reason(close_reason(&err));
                Err(err)
            }
        }
    }
}

/// The local agent the server may use.
pub(super) struct AgentForward {
    pub(super) endpoint: String,
    /// The session's identity, known once the keys are exchanged.
    pub(super) binding: OnceLock<AgentSessionBinding>,
}

/// Connect to the local agent for the server's use. As ssh(1) does, the agent is told which
/// session its requests come through: without that it refuses to use a key with destination
/// constraints (`ssh-add -h`), even where they allow it.
async fn connect_agent<F, Fut>(
    connect: F,
    binding: Option<&AgentSessionBinding>,
) -> std::io::Result<BoxedStream>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = std::io::Result<BoxedStream>>,
{
    let mut agent = connect().await?;
    let Some(binding) = binding else {
        return Ok(agent);
    };
    let bound = tokio::time::timeout(
        AGENT_BIND_TIMEOUT,
        AgentClient::connect(&mut agent).bind_session(binding, true),
    )
    .await;
    match bound {
        // An agent without the extension refuses it, and serves the connection all the same.
        Ok(Ok(()) | Err(russh::keys::Error::AgentFailure)) => Ok(agent),
        // One that hangs up on it, answers with something else or not at all may well know
        // the extension. The server gets no agent then, rather than one that was not told
        // which session asks.
        Ok(Err(err)) => Err(std::io::Error::other(err)),
        Err(late) => Err(late.into()),
    }
}

/// Why a live connection ended, in words for the user.
fn close_reason(err: &russh::Error) -> String {
    match err {
        russh::Error::IO(io) => match io_code(io) {
            "EIO" => io.to_string(),
            code => format!("{code}: {io}"),
        },
        russh::Error::KeepaliveTimeout => "Keepalive timeout".to_string(),
        // The peer simply went away; there is nothing to add to "disconnected".
        russh::Error::HUP | russh::Error::Disconnect | russh::Error::SendError => String::new(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use russh::keys::PrivateKey;
    use russh::keys::ssh_key::private::Ed25519Keypair;
    use russh::{client, server};
    use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};
    use tokio::sync::mpsc;

    use super::*;

    struct AnyServer;

    impl client::Handler for AnyServer {
        type Error = russh::Error;

        async fn check_server_key(
            &mut self,
            _key: &PublicKeyOrCertificate,
        ) -> Result<bool, Self::Error> {
            Ok(true)
        }
    }

    struct Host;

    impl server::Handler for Host {
        type Error = russh::Error;
    }

    /// The binding of a session with a server of its own.
    async fn binding() -> AgentSessionBinding {
        let (local, remote) = tokio::io::duplex(64 * 1024);
        let config = Arc::new(server::Config {
            keys: vec![PrivateKey::from(Ed25519Keypair::from_seed(&[7; 32]))],
            ..Default::default()
        });
        tokio::spawn(server::run_stream(config, remote, Host));
        let session = client::connect_stream(Default::default(), local, AnyServer).await;
        session.unwrap().agent_session_binding().unwrap().clone()
    }

    /// Read one agent request and return it without its length.
    async fn request(stream: &mut DuplexStream) -> Vec<u8> {
        let length = stream.read_u32().await.unwrap() as usize;
        let mut request = vec![0; length];
        stream.read_exact(&mut request).await.unwrap();
        request
    }

    /// Connect to an agent that answers the first request as `answer` does. Says whether the
    /// server gets the agent, and how many connections that took.
    async fn connected(answer: impl AsyncFnOnce(DuplexStream)) -> (bool, usize) {
        let binding = binding().await;
        let (connections, mut accepted) = mpsc::unbounded_channel();
        let connect = || {
            let (near, far) = tokio::io::duplex(64 * 1024);
            connections.send(far).unwrap();
            std::future::ready(Ok(Box::new(near) as BoxedStream))
        };
        let agent = async {
            let mut first = accepted.recv().await.unwrap();
            let request = request(&mut first).await;
            assert_eq!(request[0], 27); // SSH_AGENTC_EXTENSION
            assert!(request[5..].starts_with(b"session-bind@openssh.com"));
            assert_eq!(request.last(), Some(&1)); // a forwarded connection
            answer(first).await;
        };
        let (connected, ()) = tokio::join!(connect_agent(connect, Some(&binding)), agent);
        (
            connected.is_ok(),
            1 + usize::from(accepted.try_recv().is_ok()),
        )
    }

    #[tokio::test(start_paused = true)]
    async fn a_forwarded_agent_is_bound_to_the_session() {
        for reply in [6, 5] {
            // Success, and the failure of an agent without the extension.
            let answered = connected(async |mut agent| {
                agent.write_all(&[0, 0, 0, 1, reply]).await.unwrap();
            });
            assert_eq!(answered.await, (true, 1));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_agent_that_does_not_answer_the_binding_is_not_used_unbound() {
        assert_eq!(connected(async |agent| drop(agent)).await, (false, 1));
        // Never answers, and is let go of.
        let silent = connected(async |mut agent| {
            assert!(agent.read_u8().await.is_err());
        });
        assert_eq!(silent.await, (false, 1));
        // An answer longer than any the agent protocol has.
        let garbled = connected(async |mut agent| {
            agent.write_all(&[0xff; 4]).await.unwrap();
        });
        assert_eq!(garbled.await, (false, 1));
    }
}
