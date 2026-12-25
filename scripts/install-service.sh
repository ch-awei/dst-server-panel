#!/usr/bin/env bash
# 安装/更新 systemd 服务（需要 root）
# 用法：sudo bash scripts/install-service.sh [应用目录]
# 可选：NODE_BIN=/path/to/node sudo -E bash scripts/install-service.sh
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "请用 sudo 运行" >&2
  exit 1
fi

APP_DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
RUN_USER="${DST_PANEL_USER:-${SUDO_USER:-$(stat -c '%U' "$APP_DIR")}}"
RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"

find_node() {
  if [[ -n "${NODE_BIN:-}" && -x "${NODE_BIN}" ]]; then
    return 0
  fi
  local c
  c="$(command -v node || true)"
  if [[ -n "$c" ]]; then
    NODE_BIN="$c"
    return 0
  fi
  # nvm 等用户态安装（sudo 的 PATH 不含 nvm 目录）
  if compgen -G "${RUN_HOME}/.nvm/versions/node/*/bin/node" >/dev/null; then
    NODE_BIN="$(ls -d "${RUN_HOME}"/.nvm/versions/node/*/bin/node | sort -V | tail -1)"
    return 0
  fi
  for c in /usr/local/bin/node /usr/bin/node /opt/node*/bin/node; do
    if [[ -x "$c" ]]; then
      NODE_BIN="$c"
      return 0
    fi
  done
  return 1
}

if ! find_node; then
  echo "未找到 node，请先安装 Node.js 18+" >&2
  echo "若 node 在自定义路径，可执行：NODE_BIN=/path/to/node sudo -E bash $0 $APP_DIR" >&2
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [[ "$NODE_MAJOR" -lt 18 ]]; then
  echo "Node.js 版本过低（$("$NODE_BIN" -v)），需要 18 以上" >&2
  exit 1
fi

# tmux 可能在系统 PATH，也可能装在运行用户的 ~/.local/bin（用户态安装）
TMUX_BIN="${TMUX_BIN:-$(command -v tmux || true)}"
if [[ -z "${TMUX_BIN}" && -x "${RUN_HOME}/.local/bin/tmux" ]]; then
  TMUX_BIN="${RUN_HOME}/.local/bin/tmux"
fi
if [[ -z "${TMUX_BIN}" ]]; then
  echo "警告：未找到 tmux，面板可以启动但无法拉起游戏服；请先执行 sudo apt install -y tmux" >&2
fi

# 组装服务 PATH：标准目录 + node 与 tmux 所在目录（去重）
SVC_PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
add_path_dir() {
  local d="$1"
  [[ -z "$d" || "$d" == "." ]] && return 0
  case ":$SVC_PATH:" in
    *":$d:"*) ;;
    *) SVC_PATH="$d:$SVC_PATH" ;;
  esac
}
add_path_dir "$(dirname "$NODE_BIN")"
[[ -n "$TMUX_BIN" ]] && add_path_dir "$(dirname "$TMUX_BIN")"

UNIT=/etc/systemd/system/dst-panel.service
sed -e "s#__USER__#${RUN_USER}#g" \
    -e "s#__APP_DIR__#${APP_DIR}#g" \
    -e "s#__NODE__#${NODE_BIN}#g" \
    -e "s#__PATH__#${SVC_PATH}#g" \
    "${APP_DIR}/systemd/dst-panel.service" > "$UNIT"

systemctl daemon-reload
systemctl enable --now dst-panel

echo "==> 已安装并启动 dst-panel"
echo "    node：${NODE_BIN}"
echo "    tmux：${TMUX_BIN:-未找到}"
echo "    状态：systemctl status dst-panel"
echo "    日志：journalctl -u dst-panel -f"
echo "    地址：http://<服务器IP>:3000"
