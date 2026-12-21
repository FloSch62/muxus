//! Events and server-initiated channels for a single SSH transport.

use std::sync::{Arc, Mutex};

use napi::bindgen_prelude::Buffer;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use russh::client::{DisconnectReason, Msg, Session};
use russh::keys::PublicKeyOrCertificate;
use russh::{Channel, ChannelOpenFailure};

use super::{ClientEvent, Handshake, IncomingChannel, Shared};
use crate::channel::{lock, tunnel};
use crate::error::io_code;
use crate::stream::{connect_local, connect_tcp};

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
        let Some(endpoint) = self.shared.agent_forward.clone() else {
            reply
                .reject(ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        };
        tokio::spawn(async move {
            match connect_local(&endpoint).await {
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
