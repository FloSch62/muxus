# The Rex server Muxus is tested against: `pnpm test:rex`.
#
# Rex is not part of this repository. The image installs it from its vendor
# with the vendor's install script when it is built, from the channel
# MUXUS_REX_CHANNEL names (preview by default).
#
# Users, each with the password `<name>-pass`:
#   alice   sessions are started, attached to and ended
#   bob     has no server until a tab starts one
#   nosock  may not open channels to Unix sockets
#
# The base is Ubuntu's image from Google's mirror of Docker Hub, which asks for
# no login.
FROM mirror.gcr.io/library/ubuntu:24.04
ARG REX_CHANNEL=preview
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      openssh-server ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /run/sshd
RUN curl -fsSL https://pkgs.superlogical.com/rex/install.sh | sh -s -- --tarball --channel "$REX_CHANNEL" \
 && rex version
COPY sshd.conf /etc/ssh/sshd_config.d/00-muxus.conf
RUN for user in alice bob nosock; do \
      useradd -m -s /bin/bash "$user" && echo "$user:$user-pass" | chpasswd; \
    done
EXPOSE 22
CMD ["/usr/sbin/sshd", "-D", "-e"]
