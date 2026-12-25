#!/usr/bin/env bash
# 云服务器一键安装脚本（适用于全新的 Ubuntu / Debian 云服务器）
#
# 用法（在云服务器上以 root 或 sudo 执行）：
#   curl -fsSL https://raw.githubusercontent.com/ch-awei/dst-server-panel/main/scripts/install.sh | sudo bash
#
# 也支持先把仓库 clone 下来再执行：
#   sudo bash scripts/install.sh
#
# 可选参数：
#   --repo <url|user/repo>   GitHub 仓库地址或 user/repo，默认当前项目仓库
#   --branch <name>          分支，默认 main（不存在时自动尝试 master）
#   --dir <path>             安装目录，默认 /opt/dst-panel
#   --user <name>            面板运行用户，默认当前 sudo 用户 / root
#   --port <number>          面板端口，默认 3000
#   --skip-deps              跳过系统依赖安装（tmux / steamcmd / swap 等）
#   --no-start               只安装不启动服务
#
# 重复执行本脚本即可更新代码并重启服务，不会清空 server/data 下的存档配置。
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/ch-awei/dst-server-panel.git}"
BRANCH="${BRANCH:-main}"
APP_DIR="${APP_DIR:-/opt/dst-panel}"
PANEL_PORT="${PORT:-3000}"
RUN_USER="${DST_PANEL_USER:-}"
SKIP_DEPS=0
NO_START=0

log() { echo -e "\n\033[1;32m==> $*\033[0m"; }
warn() { echo -e "\033[1;33m警告：$*\033[0m" >&2; }
die() { echo -e "\033[1;31m错误：$*\033[0m" >&2; exit 1; }

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo) REPO_URL="${2:-}"; shift 2 ;;
    --repo=*) REPO_URL="${1#*=}"; shift ;;
    --branch) BRANCH="${2:-}"; shift 2 ;;
    --branch=*) BRANCH="${1#*=}"; shift ;;
    --dir) APP_DIR="${2:-}"; shift 2 ;;
    --dir=*) APP_DIR="${1#*=}"; shift ;;
    --user) RUN_USER="${2:-}"; shift 2 ;;
    --user=*) RUN_USER="${1#*=}"; shift ;;
    --port) PANEL_PORT="${2:-}"; shift 2 ;;
    --port=*) PANEL_PORT="${1#*=}"; shift ;;
    --skip-deps) SKIP_DEPS=1; shift ;;
    --no-start) NO_START=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "未知参数：$1（用 --help 查看用法）" ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  die "请用 root 或 sudo 运行本脚本，例如：sudo bash scripts/install.sh --repo <用户名>/<仓库名>"
fi

# ---------- 1. 解析运行用户 ----------
if [[ -z "$RUN_USER" ]]; then
  if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
    RUN_USER="$SUDO_USER"
  else
    RUN_USER="root"
  fi
fi
if ! id "$RUN_USER" >/dev/null 2>&1; then
  die "用户 ${RUN_USER} 不存在，请用 --user 指定一个已存在的用户"
fi
RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"

if [[ "$RUN_USER" == "root" ]]; then
  warn "将以 root 运行面板；更推荐用普通用户，例如重新执行并加 --user <你的用户名>"
fi

log "安装配置：目录=${APP_DIR} 用户=${RUN_USER} 端口=${PANEL_PORT} 分支=${BRANCH}"

# ---------- 2. 仓库地址 ----------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)"
if [[ -z "$REPO_URL" && -f "${SCRIPT_DIR}/../package.json" ]]; then
  # 在本地已有仓库里执行：如果目录就是当前仓库则直接用本地目录
  LOCAL_REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
  if [[ "$LOCAL_REPO_DIR" != "$APP_DIR" ]]; then
    REPO_URL="$(git -C "$LOCAL_REPO_DIR" remote get-url origin 2>/dev/null || true)"
  fi
fi

if [[ -n "$REPO_URL" && "$REPO_URL" != http://* && "$REPO_URL" != https://* && "$REPO_URL" != git@* ]]; then
  # 支持 user/repo 简写
  if [[ "$REPO_URL" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
    REPO_URL="https://github.com/${REPO_URL}.git"
  else
    die "仓库地址格式不正确：${REPO_URL}（示例：--repo 用户名/仓库名）"
  fi
fi

if [[ -z "$REPO_URL" && ! -f "${APP_DIR}/package.json" ]]; then
  die "请通过 --repo 指定 GitHub 仓库，例如：--repo 你的用户名/仓库名"
fi

# ---------- 3. 系统依赖（apt / dnf） ----------
has_apt=0
has_dnf=0
command -v apt-get >/dev/null 2>&1 && has_apt=1
command -v dnf >/dev/null 2>&1 && has_dnf=1

install_base_deps() {
  log "安装基础依赖（git / curl / tmux / steamcmd 所需库）"
  if [[ $has_apt -eq 1 ]]; then
    export DEBIAN_FRONTEND=noninteractive
    dpkg --add-architecture i386 || true
    apt-get update -y
    apt-get install -y ca-certificates curl tar xz-utils git tmux iproute2 || true
    apt-get install -y lib32gcc-s1 || apt-get install -y lib32gcc1 || true
    if ! command -v steamcmd >/dev/null 2>&1; then
      echo "==> 安装 steamcmd"
      apt-get install -y software-properties-common || true
      add-apt-repository -y multiverse >/dev/null 2>&1 || true
      apt-get update -y || true
      apt-get install -y steamcmd || install_steamcmd_tarball
    fi
    # 部分精简系统缺少 32 位运行库，装不上也不阻塞面板启动
    apt-get install -y lib32stdc++6 >/dev/null 2>&1 || true
  elif [[ $has_dnf -eq 1 ]]; then
    dnf install -y ca-certificates curl tar xz git tmux iproute || true
    dnf install -y glibc.i686 libstdc++.i686 >/dev/null 2>&1 || true
    command -v steamcmd >/dev/null 2>&1 || install_steamcmd_tarball
  else
    warn "未识别的包管理器，请手动确保已安装：git curl tar xz tmux steamcmd"
  fi
}

install_steamcmd_tarball() {
  echo "==> 软件源没有 steamcmd，改用官方压缩包装到 /opt/steamcmd"
  mkdir -p /opt/steamcmd
  curl -fsSL "https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz" | tar -xz -C /opt/steamcmd
  chown -R "$RUN_USER":"$RUN_USER" /opt/steamcmd
  ln -sf /opt/steamcmd/steamcmd.sh /usr/local/bin/steamcmd
}

ensure_swap() {
  if [[ ! -s /proc/swaps ]] || ! swapon --show 2>/dev/null | grep -q .; then
    log "未检测到 swap，创建 2G swapfile"
    fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  else
    echo "==> swap 已启用"
  fi
}

if [[ $SKIP_DEPS -eq 0 ]]; then
  install_base_deps
  ensure_swap
fi

# ---------- 4. Node.js（系统没有或版本过低时自动装到 /usr/local） ----------
NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
fi

if [[ "${NODE_MAJOR:-0}" -lt 18 ]]; then
  NODE_VERSION="${NODE_VERSION:-20.18.1}"
  case "$(uname -m)" in
    x86_64|amd64) NODE_ARCH="x64" ;;
    aarch64|arm64) NODE_ARCH="arm64" ;;
    *) die "暂不支持的 CPU 架构：$(uname -m)，请手动安装 Node.js 18+ 后重试" ;;
  esac
  log "安装 Node.js v${NODE_VERSION} 到 /usr/local"
  NODE_TAR="node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz"
  NODE_DIR="/opt/node-v${NODE_VERSION}-linux-${NODE_ARCH}"
  if [[ ! -x "${NODE_DIR}/bin/node" ]]; then
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TAR}" -o "/tmp/${NODE_TAR}"
    mkdir -p /opt
    tar -xJf "/tmp/${NODE_TAR}" -C /opt
    rm -f "/tmp/${NODE_TAR}"
  fi
  for b in node npm npx; do
    ln -sf "${NODE_DIR}/bin/${b}" "/usr/local/bin/${b}"
  done
  hash -r
fi
log "Node.js 版本：$(node -v)（$(command -v node)）"

# ---------- 5. 拉取代码 ----------
if [[ -d "${APP_DIR}/.git" ]]; then
  log "更新已有仓库：${APP_DIR}"
  git config --global --add safe.directory "$APP_DIR" >/dev/null 2>&1 || true
  git -C "$APP_DIR" remote set-url origin "$REPO_URL" 2>/dev/null || true
  # 优先使用指定分支，不存在则尝试 master
  if ! git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH" 2>/dev/null; then
    if [[ "$BRANCH" == "main" ]] && git -C "$APP_DIR" fetch --depth 1 origin master 2>/dev/null; then
      BRANCH="master"
    else
      die "无法从仓库拉取分支 ${BRANCH}，请检查仓库地址、分支名以及服务器网络"
    fi
  fi
  git -C "$APP_DIR" checkout -B "$BRANCH" FETCH_HEAD
  git -C "$APP_DIR" reset --hard FETCH_HEAD
elif [[ -f "${APP_DIR}/package.json" && -z "$REPO_URL" ]]; then
  log "使用本地目录：${APP_DIR}"
elif [[ -n "$REPO_URL" ]]; then
  log "克隆仓库：${REPO_URL}（分支 ${BRANCH}）"
  mkdir -p "$(dirname "$APP_DIR")"
  if [[ -e "$APP_DIR" && -n "$(ls -A "$APP_DIR" 2>/dev/null)" ]]; then
    die "目录 ${APP_DIR} 已存在且非空，请先清空或改用 --dir 指定其他目录"
  fi
  if ! git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR" 2>/dev/null; then
    if [[ "$BRANCH" == "main" ]]; then
      warn "分支 main 不存在，尝试 master 分支"
      BRANCH="master"
      git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR" || die "克隆失败，请检查仓库是否为公开仓库、地址是否正确"
    else
      die "克隆失败，请检查仓库是否为公开仓库、地址与分支是否正确"
    fi
  fi
else
  die "未找到仓库，请用 --repo 指定 GitHub 仓库"
fi

# 保护已有运行数据
mkdir -p "${APP_DIR}/server/data"
chown -R "$RUN_USER":"$RUN_USER" "$APP_DIR"

run_as_user() {
  if [[ "$RUN_USER" == "root" ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo -u "$RUN_USER" -H "$@"
  else
    su -s /bin/bash "$RUN_USER" -c "$(printf '%q ' "$@")"
  fi
}

# ---------- 6. 安装依赖并构建前端 ----------
log "安装 npm 依赖（可能需要几分钟）"
cd "$APP_DIR"
if [[ -f package-lock.json ]]; then
  run_as_user npm ci --no-audit --no-fund
else
  run_as_user npm install --no-audit --no-fund
fi

log "构建前端"
run_as_user npm run build

# ---------- 7. 安装并启动 systemd 服务 ----------
if [[ $NO_START -eq 1 ]]; then
  log "已跳过服务安装与启动（--no-start）"
  exit 0
fi

if ! command -v systemctl >/dev/null 2>&1 || [[ ! -d /run/systemd/system ]]; then
  die "当前系统未使用 systemd，无法安装开机自启服务；可手动执行：cd ${APP_DIR} && PORT=${PANEL_PORT} npm start"
fi

log "安装 systemd 服务并启动"
DST_PANEL_USER="$RUN_USER" bash "${APP_DIR}/scripts/install-service.sh" "$APP_DIR"

# 端口不是 3000 时覆盖 unit 中的端口
if [[ "$PANEL_PORT" != "3000" ]]; then
  sed -i "s/^Environment=PORT=.*/Environment=PORT=${PANEL_PORT}/" /etc/systemd/system/dst-panel.service
  systemctl daemon-reload
  systemctl restart dst-panel
fi

# ---------- 8. 放行本机防火墙（ufw / firewalld），云安全组仍需在控制台放行 ----------
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  log "检测到 ufw 已启用，放行面板与游戏端口"
  ufw allow "${PANEL_PORT}/tcp" >/dev/null || true
  ufw allow 10999/udp >/dev/null || true
  ufw allow 11000/udp >/dev/null || true
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  log "检测到 firewalld 已启用，放行面板与游戏端口"
  firewall-cmd --permanent --add-port="${PANEL_PORT}/tcp" >/dev/null || true
  firewall-cmd --permanent --add-port=10999/udp >/dev/null || true
  firewall-cmd --permanent --add-port=11000/udp >/dev/null || true
  firewall-cmd --reload >/dev/null || true
fi

# ---------- 9. 输出访问信息 ----------
sleep 2
if ! systemctl is-active --quiet dst-panel; then
  warn "dst-panel 服务未处于运行状态，请查看日志：journalctl -u dst-panel -n 50 --no-pager"
fi

IP_ADDR="$(hostname -I 2>/dev/null | awk '{print $1}')"
[[ -z "$IP_ADDR" ]] && IP_ADDR="<服务器公网IP>"

cat <<EOF

============================================================
 安装完成！
------------------------------------------------------------
 面板地址：   http://${IP_ADDR}:${PANEL_PORT}
 首次访问请先设置管理员账号密码，再按页面提示完成环境检查。
 若打不开面板，请到云厂商控制台「安全组 / 防火墙」放行：
   - ${PANEL_PORT}/TCP（面板网页）
   - 10999/UDP、11000/UDP（游戏端口）

 常用命令：
   systemctl status dst-panel      查看运行状态
   systemctl restart dst-panel     重启面板
   journalctl -u dst-panel -f      查看面板日志
   sudo bash ${APP_DIR}/scripts/install.sh --repo ...  更新并重启

 安装目录：${APP_DIR}
============================================================
EOF
