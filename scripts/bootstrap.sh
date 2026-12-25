#!/usr/bin/env bash
# 只做需要 root 的事：安装 steamcmd / tmux、创建 swap。
# 用法：sudo bash scripts/bootstrap.sh
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "请用 sudo 运行：sudo bash scripts/bootstrap.sh" >&2
  exit 1
fi

RUN_USER="${SUDO_USER:-$(logname 2>/dev/null || echo root)}"
echo "==> 目标用户: ${RUN_USER}"

if command -v apt-get >/dev/null 2>&1; then
  echo "==> 检测到 apt"
  dpkg --add-architecture i386 || true
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl tar tmux lib32gcc-s1 || \
    DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl tar tmux lib32gcc1

  if ! command -v steamcmd >/dev/null 2>&1; then
    echo "==> 安装 steamcmd"
    apt-get install -y software-properties-common || true
    add-apt-repository -y multiverse || true
    apt-get update -y || true
    DEBIAN_FRONTEND=noninteractive apt-get install -y steamcmd || {
      echo "==> 软件源没有 steamcmd，改用官方压缩包安装到 /opt/steamcmd"
      mkdir -p /opt/steamcmd
      curl -sqL "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz" | tar zxvf - -C /opt/steamcmd
      chown -R "${RUN_USER}":"${RUN_USER}" /opt/steamcmd
      ln -sf /opt/steamcmd/steamcmd.sh /usr/local/bin/steamcmd
    }
  fi
elif command -v dnf >/dev/null 2>&1; then
  echo "==> 检测到 dnf"
  dnf install -y tmux tar curl glibc.i686 libstdc++.i686 || true
  if ! command -v steamcmd >/dev/null 2>&1; then
    mkdir -p /opt/steamcmd
    curl -sqL "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz" | tar zxvf - -C /opt/steamcmd
    chown -R "${RUN_USER}":"${RUN_USER}" /opt/steamcmd
    ln -sf /opt/steamcmd/steamcmd.sh /usr/local/bin/steamcmd
  fi
else
  echo "未识别的包管理器，请手动安装 tmux 与 steamcmd" >&2
fi

if [[ ! -s /proc/swaps ]] || ! swapon --show 2>/dev/null | grep -q .; then
  echo "==> 未检测到 swap，创建 2G /swapfile"
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
else
  echo "==> swap 已启用"
fi

echo
echo "==> 依赖安装完成。接下来用运行用户执行："
echo "    steamcmd +login anonymous +app_update 343050 validate +quit"
echo "    或直接在面板初始化向导里点「安装 / 更新 DST」。"
