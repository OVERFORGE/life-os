#!/usr/bin/env bash
set -euo pipefail

echo "=== LifeOS Oracle Cloud Ubuntu Setup ==="

if [ "$EUID" -ne 0 ]; then
  SUDO="sudo"
else
  SUDO=""
fi

# 1. Install Docker Engine & Docker Compose plugin (idempotent)
if ! command -v docker >/dev/null 2>&1; then
  echo "[1/4] Installing Docker Engine and Docker Compose plugin..."
  $SUDO apt-get update -y
  $SUDO apt-get install -y ca-certificates curl gnupg lsb-release git
  $SUDO install -m 0755 -d /etc/apt/keyrings
  if [ ! -f /etc/apt/keyrings/docker.asc ]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg | $SUDO tee /etc/apt/keyrings/docker.asc >/dev/null
    $SUDO chmod a+r /etc/apt/keyrings/docker.asc
  fi
  ARCH=$(dpkg --print-architecture)
  CODENAME=$(. /etc/os-release && echo "$VERSION_CODENAME")
  echo "deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable" | \
    $SUDO tee /etc/apt/sources.list.d/docker.list >/dev/null
  $SUDO apt-get update -y
  $SUDO apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
else
  echo "[1/4] Docker already installed."
fi

# Add current user to docker group
if [ -n "${USER:-}" ] && ! id -nG "$USER" | grep -qw docker; then
  $SUDO usermod -aG docker "$USER" || true
fi

# 2. Configure 2 GB swap safety net if no swap exists
if [ -z "$(swapon --show --noheadings)" ]; then
  echo "[2/4] Creating 2 GB swapfile..."
  $SUDO fallocate -l 2G /swapfile || $SUDO dd if=/dev/zero of=/swapfile bs=1M count=2048
  $SUDO chmod 600 /swapfile
  $SUDO mkswap /swapfile
  $SUDO swapon /swapfile
  if ! grep -q '/swapfile' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
  fi
else
  echo "[2/4] Swap already configured."
fi

# 3. Open ports 80 and 443 in Oracle Ubuntu iptables (Oracle images block HTTP/HTTPS by default)
echo "[3/4] Opening ports 80 and 443 in OS firewall..."
for port in 80 443; do
  if ! $SUDO iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    $SUDO iptables -I INPUT 6 -m state --state NEW -p tcp --dport "$port" -j ACCEPT || \
      $SUDO iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
  fi
done

if command -v netfilter-persistent >/dev/null 2>&1; then
  $SUDO netfilter-persistent save || true
elif [ -d /etc/iptables ]; then
  $SUDO sh -c 'iptables-save > /etc/iptables/rules.v4' || true
fi

echo "[4/4] Setup complete!"
echo ""
echo "Next steps:"
echo "  1. Log out and back in (or run: newgrp docker) so docker works without sudo."
echo "  2. Clone your repo: git clone <your-repo-url> life-os && cd life-os"
echo "  3. Copy .env.production.example to .env.production and fill in your values."
echo "  4. Run: ./scripts/deploy-oci.sh"
