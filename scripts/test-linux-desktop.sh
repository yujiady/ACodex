#!/bin/sh
set -eu
# 本脚本在 dbus-run-session 和 xvfb-run 内运行，只操作一次性 CI 用户的密钥环。
export XDG_CURRENT_DESKTOP=GNOME
printf '%s' 'acodex-ci-keyring' | gnome-keyring-daemon --daemonize --unlock --components=secrets
openbox > test-output/openbox.txt 2>&1 &
wm_pid=$!
trap 'kill "$wm_pid" 2>/dev/null || true' EXIT HUP INT TERM
# 等待窗口管理器发布就绪属性，不能用固定延迟假定慢速 ARM runner 已完成初始化。
attempt=0
until xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id'; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 50 ] || exit 1
  sleep 0.1
done
node tests/desktop-suite.cjs
