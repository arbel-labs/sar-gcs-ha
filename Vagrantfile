# -*- mode: ruby -*-
# vi: set ft=ruby :
#
# Lab Jarkom Lanjut — HA GCS Backend
#
# Semua VM didefinisikan dari satu tabel di bawah. Kalau laptop kurang RAM, kecilkan angka mem
# (lihat juga "Rencana B" di docs/ROADMAP.md).
#
# URUTAN PENTING: ctrl ada di baris paling atas. VirtualBox menyalakan VM satu per satu sesuai
# urutan tabel, dan ctrl harus siap duluan karena dia yang membuat SSH key lab dan file vault
# (disimpan di folder .lab/ yang tidak ikut git). Node lain mengambil public key dari situ.

BOX = "bento/ubuntu-24.04"
# Versi box dikunci supaya lab yang dibangun ulang (atau di laptop lain) memakai image yang sama persis
# dengan yang sudah diuji. Naikkan dengan sengaja, lalu uji ulang (lihat README, "Versi yang teruji").
BOX_VERSION = "202510.26.0"

NODES = [
  # ctrl 1280: Ansible, backup, dan sejak Fase 14 juga Prometheus + Grafana. Tambahannya diambil dari kedua LB, yang hanya
  # memakai ±200 MB, jadi jumlah RAM semua VM tetap sama.
  { name: "ctrl", ip: "192.168.10.40", mem: 1280 },
  { name: "lb1",  ip: "192.168.10.11", mem: 384 },
  { name: "lb2",  ip: "192.168.10.12", mem: 384 },
  { name: "web1", ip: "192.168.10.21", mem: 512 },
  { name: "web2", ip: "192.168.10.22", mem: 512 },
  { name: "web3", ip: "192.168.10.23", mem: 512 },
  { name: "db1",  ip: "192.168.10.31", mem: 1024 },
  { name: "db2",  ip: "192.168.10.32", mem: 1024 },
  { name: "db3",  ip: "192.168.10.33", mem: 1024 },
  # Node demo scale-out (Fase 5). Tidak ikut `vagrant up` biasa, nyalakan manual:
  #   vagrant up web4      vagrant up db4
  { name: "web4", ip: "192.168.10.24", mem: 512,  autostart: false },
  { name: "db4",  ip: "192.168.10.34", mem: 1024, autostart: false },
  # Fase 6 (opsional): edge mesh. Satu VM berisi node A/B/C sebagai network namespace, VM-nya sendiri = gateway D.
  #   vagrant up edge
  { name: "edge", ip: "192.168.10.50", mem: 384,  autostart: false },
]

Vagrant.configure("2") do |config|
  config.vm.box = BOX
  config.vm.box_version = BOX_VERSION
  config.vm.box_check_update = false
  # Jangan tulis /vagrant ke /etc/fstab. Kalau ditulis, /vagrant ter-mount dua kali bertumpuk (oleh systemd saat
  # boot, lalu oleh `vagrant up`), dan opsi _netdev hanya menempel di lapisan atas. Saat shutdown lapisan atas
  # dilepas duluan, systemd menganggap sisanya mount lokal dan membuang urutan network-online.target /
  # remote-fs-pre.target dari vagrant.mount, sehingga job yang menunggunya tidak pernah dibangunkan: halt macet
  # sampai "Forcing shutdown" (bukti: docs/hasil/fase8-fondasi.md). Dengan false, `vagrant up` menghapus baris
  # fstab lama dan /vagrant hanya di-mount sekali oleh Vagrant.
  config.vm.allow_fstab_modification = false

  NODES.each do |n|
    config.vm.define n[:name], autostart: n.fetch(:autostart, true) do |node|
      node.vm.hostname = n[:name]
      node.vm.network "private_network", ip: n[:ip]
      # Port SSH di laptop tetap per VM: 2200 + oktet terakhir IP (ctrl 2240, lb1 2211, web1 2221, db1 2231).
      # Bawaan Vagrant memilih port otomatis saat boot (auto_correct). Akibatnya VM yang menyala duluan bisa
      # mengambil port milik VM yang sedang *saved*, lalu VM itu gagal di-resume ("port ... already in use").
      node.vm.network "forwarded_port", id: "ssh", guest: 22, host: 2200 + n[:ip].split(".").last.to_i,
                                        host_ip: "127.0.0.1", auto_correct: false

      node.vm.provider "virtualbox" do |vb|
        vb.name = "jarkom-#{n[:name]}"
        vb.memory = n[:mem]
        vb.cpus = 1
        vb.linked_clone = true
        # Jam VM diatur chrony (role common: ctrl = server NTP lab). Sinkron jam bawaan VirtualBox Guest
        # Additions dimatikan supaya tidak ada dua pengatur jam yang saling menimpa. Berlaku sejak VM
        # dinyalakan dari keadaan mati (bukan saat resume).
        vb.customize ["setextradata", :id, "VBoxInternal/Devices/VMMDev/0/Config/GetHostTimeDisabled", "1"]
      end

      if n[:name] == "ctrl"
        # Ansible mengabaikan ansible.cfg di folder world-writable, jadi shared folder di ctrl
        # di-mount dengan izin 775/664.
        node.vm.synced_folder ".", "/vagrant", mount_options: ["dmode=775", "fmode=664"]
        node.vm.provision "shell", path: "scripts/provision-ctrl.sh"
      else
        node.vm.provision "shell", path: "scripts/provision-node.sh"
      end
    end
  end
end
