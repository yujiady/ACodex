#!/bin/sh
set -eu
interactive=1
# @param $1 错误描述；@return 无返回值，显示提示并退出；@throws 无。
fail() { if [ "$interactive" -eq 1 ] && command -v zenity >/dev/null 2>&1; then zenity --error --text="$1" 2>/dev/null || true; fi; printf '%s\n' "$1" >&2; exit 1; }
destination=''
if [ "${1:-}" = '--target' ]; then
  # 显式指定目录供终端及自动验收使用，不能因系统装有 zenity 而等待图形确认。
  interactive=0
  [ "$#" -eq 2 ] || fail 'Usage: installer.run --target /your/folder'
  destination=$2
elif [ "$#" -gt 0 ]; then
  fail 'Usage: installer.run [--target /your/folder]'
elif command -v zenity >/dev/null 2>&1; then
  destination=$(zenity --file-selection --directory --title='ACodex - Choose installation folder') || exit 0
elif command -v kdialog >/dev/null 2>&1; then
  destination=$(kdialog --getexistingdirectory "$HOME" --title 'ACodex - Choose installation folder') || exit 0
elif [ -t 0 ]; then
  printf 'ACodex installation folder [%s/.local/opt/ACodex]: ' "$HOME"
  IFS= read -r destination
  destination=${destination:-"$HOME/.local/opt/ACodex"}
else
  fail 'No graphical folder picker found. Run from a terminal, or use --target /your/folder.'
fi
[ -n "$destination" ] || exit 0
case "$destination" in /*) ;; *) fail 'Please use an absolute installation path.' ;; esac
mkdir -p -- "$destination" || fail 'Cannot create installation folder.'
target="$destination/ACodex-__ARCH__.AppImage"
if [ -e "$target" ]; then
  if [ "$interactive" -eq 1 ] && command -v zenity >/dev/null 2>&1; then zenity --question --text="Replace existing application at $target ?" || exit 0
  elif [ "$interactive" -eq 1 ] && [ -t 0 ]; then printf 'Replace %s ? [y/N] ' "$target"; IFS= read -r answer; [ "$answer" = y ] || exit 0
  else fail 'Application already exists; choose another folder.'; fi
fi
# 先在目标目录验证临时文件，防止下载损坏或安装中断覆盖原应用。
temporary=$(mktemp "$destination/.acodex-install-XXXXXX") || fail 'Cannot write to chosen folder.'
trap 'rm -f -- "$temporary"' EXIT
trap 'exit 1' HUP INT TERM
payload_line=$(awk '/^__ACODEX_PAYLOAD__$/ { print NR + 1; exit }' "$0")
[ -n "$payload_line" ] || fail 'Installer payload missing.'
tail -n +"$payload_line" "$0" > "$temporary"
actual=$(sha256sum "$temporary" | cut -d ' ' -f 1)
[ "$actual" = '__SHA256__' ] || fail 'Checksum failed. Please download the installer again.'
# Linux 的命名空间隔离需要宿主提供 bubblewrap；使用发行版包管理器安装以匹配宿主内核与安全策略。
# @param $@ 固定的包管理器命令；@return 包管理器退出码；@throws 授权或安装失败时停止安装。
run_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"
  elif command -v pkexec >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then pkexec "$@"
  elif command -v sudo >/dev/null 2>&1; then sudo "$@"
  else fail 'Cannot authorize sandbox setup. Install using the system package installer (.deb).'; fi
}
if ! command -v bwrap >/dev/null 2>&1 || ! command -v socat >/dev/null 2>&1; then
  printf '%s\n' 'Preparing the system sandbox (bubblewrap and socat)…'
  if command -v apt-get >/dev/null 2>&1; then run_root "$(command -v apt-get)" install -y bubblewrap socat || fail 'Sandbox setup failed.'
  elif command -v dnf >/dev/null 2>&1; then run_root "$(command -v dnf)" install -y bubblewrap socat || fail 'Sandbox setup failed.'
  elif command -v zypper >/dev/null 2>&1; then run_root "$(command -v zypper)" --non-interactive install bubblewrap socat || fail 'Sandbox setup failed.'
  elif command -v pacman >/dev/null 2>&1; then run_root "$(command -v pacman)" -S --needed --noconfirm bubblewrap socat || fail 'Sandbox setup failed.'
  elif command -v apk >/dev/null 2>&1; then run_root "$(command -v apk)" add bubblewrap socat || fail 'Sandbox setup failed.'
  else fail 'Unsupported Linux package manager. Use an installer for your distribution.'; fi
fi
command -v bwrap >/dev/null 2>&1 && command -v socat >/dev/null 2>&1 || fail 'Sandbox dependencies are unavailable; installation stopped.'
# Ubuntu 23.10 起默认禁止非特权用户创建命名空间，bwrap 需要一份放行 userns 的 AppArmor 配置才能启动。
if ! bwrap --unshare-user --dev-bind / / true >/dev/null 2>&1 && [ -d /etc/apparmor.d ] && [ ! -e /etc/apparmor.d/bwrap ]; then
  printf '%s\n' 'Allowing bubblewrap to create user namespaces…'
  run_root tee /etc/apparmor.d/bwrap >/dev/null <<'ACODEX_APPARMOR'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
ACODEX_APPARMOR
  run_root systemctl reload apparmor >/dev/null 2>&1 || run_root apparmor_parser -r /etc/apparmor.d/bwrap >/dev/null 2>&1 || true
  bwrap --unshare-user --dev-bind / / true >/dev/null 2>&1 || printf '%s\n' 'User namespaces are still restricted; ACodex will show the manual steps under Help → Check sandbox.' >&2
fi
chmod 755 "$temporary"
mv -f -- "$temporary" "$target"
trap - EXIT HUP INT TERM
printf 'ACodex installed: %s\nRun this AppImage to start.\n' "$target"
if [ "$interactive" -eq 1 ] && command -v zenity >/dev/null 2>&1; then zenity --info --text="ACodex installed: $target" || true; fi
exit 0
__ACODEX_PAYLOAD__
