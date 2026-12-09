# The tmux Muxus is tested against: `pnpm test:tmux`.
#
# tmux comes from the distribution the image is built on, which MUXUS_TMUX_BASE
# names: ubuntu:24.04 has tmux 3.4, ubuntu:22.04 has 3.2a, the oldest Muxus
# attaches to.
#
# Users, each with the password `<name>-pass`:
#   alice    sessions are started, attached to and ended
#   bob      has no tmux server until a tab starts one
#   narrow   may open two channels per connection
ARG BASE=ubuntu:24.04
FROM ${BASE}
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      openssh-server tmux less \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/sshd \
 && echo 'export LANG=C.UTF-8' > /etc/profile.d/muxus-lang.sh
COPY sshd.conf /etc/ssh/sshd_config.d/00-muxus.conf
RUN for user in alice bob narrow; do \
      useradd -m -s /bin/bash "$user" && echo "$user:$user-pass" | chpasswd; \
    done
EXPOSE 22
CMD ["/usr/sbin/sshd", "-D", "-e"]
