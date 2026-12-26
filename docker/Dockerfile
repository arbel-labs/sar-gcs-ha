FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive
ENV container=docker

RUN apt-get update -qq && \
    apt-get install -y -qq \
      systemd \
      systemd-sysv \
      openssh-server \
      sudo \
      python3 \
      iproute2 \
      iputils-ping \
      curl \
      ca-certificates && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

# Bersihkan unit systemd yang tidak relevan di dalam container
RUN rm -f /lib/systemd/system/multi-user.target.wants/* \
          /etc/systemd/system/*.wants/* \
          /lib/systemd/system/local-fs.target.wants/* \
          /lib/systemd/system/sockets.target.wants/*udev* \
          /lib/systemd/system/sockets.target.wants/*initctl* \
          /lib/systemd/system/sysinit.target.wants/systemd-tmpfiles-setup* \
          /lib/systemd/system/systemd-update-utmp*

# Buat user vagrant (sama seperti box bento/ubuntu-24.04) dengan passwordless sudo
RUN useradd -m -s /bin/bash vagrant && \
    echo "vagrant:vagrant" | chpasswd && \
    echo "vagrant ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/vagrant && \
    chmod 0440 /etc/sudoers.d/vagrant

# Aktifkan SSH server saat boot systemd
RUN mkdir -p /var/run/sshd && \
    systemctl enable ssh

STOPSIGNAL SIGRTMIN+3

CMD ["/sbin/init"]
