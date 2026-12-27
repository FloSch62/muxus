use std::sync::Arc;
use std::time::Duration;

use russh::keys::PrivateKey;
use russh::keys::ssh_key::private::Ed25519Keypair;
use russh::server::{self, Auth};
use russh::{Channel, ChannelId};
use tokio::sync::mpsc;
use tokio::time::Instant;

use super::*;

/// How far the server goes with a session channel before it falls silent.
#[derive(Clone, Copy, PartialEq)]
enum Server {
    OpensAfter(Duration),
    IgnoresRequests,
    StartsSilentSubsystem,
}

struct ServerHandler {
    behaviour: Server,
    closed: mpsc::UnboundedSender<()>,
}

impl server::Handler for ServerHandler {
    type Error = russh::Error;

    async fn auth_none(&mut self, _user: &str) -> std::result::Result<Auth, Self::Error> {
        Ok(Auth::Accept)
    }

    async fn channel_open_session(
        &mut self,
        _channel: Channel<server::Msg>,
        reply: server::ChannelOpenHandle,
        _session: &mut server::Session,
    ) -> std::result::Result<(), Self::Error> {
        let Server::OpensAfter(delay) = self.behaviour else {
            reply.accept().await;
            return Ok(());
        };
        tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            reply.accept().await;
        });
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut server::Session,
    ) -> std::result::Result<(), Self::Error> {
        if self.behaviour != Server::IgnoresRequests {
            session.channel_success(channel)?;
        }
        Ok(())
    }

    async fn subsystem_request(
        &mut self,
        channel: ChannelId,
        _name: &str,
        session: &mut server::Session,
    ) -> std::result::Result<(), Self::Error> {
        if self.behaviour == Server::StartsSilentSubsystem {
            session.channel_success(channel)?;
        }
        Ok(())
    }

    async fn channel_close(
        &mut self,
        _channel: ChannelId,
        _session: &mut server::Session,
    ) -> std::result::Result<(), Self::Error> {
        let _ = self.closed.send(());
        Ok(())
    }
}

/// A client logged in to a server of its own, and the channel closes that server sees.
async fn connected(behaviour: Server) -> (SshClient, mpsc::UnboundedReceiver<()>) {
    let key = PrivateKey::from(Ed25519Keypair::from_seed(&[7; 32]));
    let trusted = key.public_key().to_bytes().unwrap();
    let (local, remote) = tokio::io::duplex(64 * 1024);
    let (closed, closes) = mpsc::unbounded_channel();
    let config = Arc::new(server::Config {
        keys: vec![key],
        inactivity_timeout: None,
        ..Default::default()
    });
    tokio::spawn(async move {
        let handler = ServerHandler { behaviour, closed };
        server::run_stream(config, remote, handler)
            .await
            .unwrap()
            .await
    });
    let shared = Arc::new(Shared {
        callbacks: Mutex::new(None),
        x11: Mutex::new(None),
        accepted_key: Mutex::new(Some(trusted)),
        handshake: Mutex::new(None),
        close_reason: Mutex::new(None),
        closed: watch::channel(false).0,
        remote_forwards: Mutex::new(HashMap::new()),
        agent_forward: None,
    });
    let handler = ClientHandler {
        shared: shared.clone(),
    };
    let mut handle = russh::client::connect_stream(Arc::new(Config::default()), local, handler)
        .await
        .unwrap();
    assert!(handle.authenticate_none("tester").await.unwrap().success());
    let client = SshClient {
        inner: Arc::new(ClientInner {
            options: ClientOptions {
                host: String::new(),
                port: 22,
                proxy_command: None,
                kex: None,
                host_key: None,
                cipher: None,
                mac: None,
                compression: None,
                keepalive_interval_ms: None,
                keepalive_count_max: None,
                agent_forward: None,
            },
            via: Mutex::new(None),
            handle: RwLock::new(Some(handle)),
            shared,
            started: AtomicBool::new(true),
            abort: watch::channel(false).0,
            unanswered_opens: Arc::default(),
        }),
    };
    (client, closes)
}

fn shell() -> SessionRequest {
    SessionRequest {
        pty: None,
        env: None,
        x11: None,
        command: None,
        subsystem: None,
    }
}

fn assert_timed_out<T>(result: Result<T>) {
    let Err(err) = result else {
        panic!("a silent server should not get this far");
    };
    assert!(err.reason.starts_with("[ETIMEDOUT]"), "{}", err.reason);
}

#[tokio::test(start_paused = true)]
async fn a_channel_opened_after_it_was_given_up_on_is_closed() {
    let delay = SETUP_TIMEOUT + Duration::from_secs(30);
    let (client, mut closed) = connected(Server::OpensAfter(delay)).await;
    let asked = Instant::now();
    assert_timed_out(client.open_session(shell()).await);
    assert!(asked.elapsed() < delay);
    assert!(closed.try_recv().is_err());
    assert!(closed.recv().await.is_some());
    assert!(asked.elapsed() >= delay);
}

#[tokio::test(start_paused = true)]
async fn a_server_that_opens_no_channels_is_asked_for_only_so_many() {
    let delay = Duration::from_secs(24 * 60 * 60);
    let (client, mut closed) = connected(Server::OpensAfter(delay)).await;
    for _ in 0..MAX_UNANSWERED_OPENS {
        assert_timed_out(client.open_session(shell()).await);
    }
    // Retries do not reach the server any more, and leave nothing behind that waits for it.
    let refused = Instant::now();
    for _ in 0..MAX_UNANSWERED_OPENS {
        assert_timed_out(client.open_session(shell()).await);
        assert_timed_out(client.open_sftp().await);
    }
    assert_eq!(refused.elapsed(), Duration::ZERO);
    tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    assert_eq!(Arc::strong_count(&client.inner), 1 + MAX_UNANSWERED_OPENS);
    assert!(!client.closed());

    // It opens them after all. Each is closed, and then the server is asked again.
    for _ in 0..MAX_UNANSWERED_OPENS {
        assert!(closed.recv().await.is_some());
    }
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert!(closed.try_recv().is_err());
    assert_eq!(Arc::strong_count(&client.inner), 1);
    let asked = Instant::now();
    assert_timed_out(client.open_session(shell()).await);
    assert!(asked.elapsed() >= SETUP_TIMEOUT);
}

#[tokio::test(start_paused = true)]
async fn what_waits_for_a_silent_server_ends_with_the_connection() {
    let delay = Duration::from_secs(24 * 60 * 60);
    let (client, _closed) = connected(Server::OpensAfter(delay)).await;
    for _ in 0..3 {
        assert_timed_out(client.open_session(shell()).await);
    }
    assert_eq!(Arc::strong_count(&client.inner), 4);
    client.close().await.unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(Arc::strong_count(&client.inner), 1);
}

#[tokio::test(start_paused = true)]
async fn a_login_held_up_by_the_servers_session_setup_still_opens() {
    let (client, _closed) = connected(Server::OpensAfter(Duration::from_secs(30))).await;
    assert!(client.open_session(shell()).await.is_ok());
}

#[tokio::test(start_paused = true)]
async fn a_setup_the_server_never_answers_ends_with_its_channel_closed() {
    let (client, mut closed) = connected(Server::IgnoresRequests).await;
    assert_timed_out(client.open_session(shell()).await);
    assert!(closed.recv().await.is_some());
    assert_timed_out(client.open_sftp().await);
    assert!(closed.recv().await.is_some());

    let (client, mut closed) = connected(Server::StartsSilentSubsystem).await;
    assert_timed_out(client.open_sftp().await);
    assert!(closed.recv().await.is_some());
}

#[tokio::test(start_paused = true)]
async fn a_channel_closed_from_this_side_reads_as_closed() {
    let (client, mut closed) = connected(Server::StartsSilentSubsystem).await;
    let channel = client.open_session(shell()).await.unwrap();
    channel.close().await.unwrap();
    let event = tokio::time::timeout(Duration::from_secs(60), channel.read()).await;
    assert_eq!(event.expect("the channel ends").unwrap().kind, "close");
    assert!(closed.recv().await.is_some());
}
