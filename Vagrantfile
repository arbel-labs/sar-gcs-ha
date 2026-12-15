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

NODES = [
  { name: "ctrl", ip: "192.168.10.40", mem: 1024 },
  { name: "lb1",  ip: "192.168.10.11", mem: 512 },
  { name: "lb2",  ip: "192.168.10.12", mem: 512 },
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
  config.vm.box_check_update = false

  NODES.each do |n|
    config.vm.define n[:name], autostart: n.fetch(:autostart, true) do |node|
      node.vm.hostname = n[:name]
      node.vm.network "private_network", ip: n[:ip]

      node.vm.provider "virtualbox" do |vb|
        vb.name = "jarkom-#{n[:name]}"
        vb.memory = n[:mem]
        vb.cpus = 1
        vb.linked_clone = true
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
