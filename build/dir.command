#!/bin/sh
set -eu
script_directory=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
if [ ! -d "$script_directory/ACodex.app" ]; then
  printf '%s\n' '请从 ACodex 的 DMG 镜像中运行此脚本。' >&2
  exit 1
fi
# 目录与源路径通过 argv 传递，避免把用户路径拼成 AppleScript 代码。
osascript - "$script_directory/ACodex.app" <<'APPLESCRIPT'
-- @param argv 源应用路径；@return 无返回值；@throws 用户取消时正常退出，复制失败时显示原生错误。
on run argv
  try
    set sourceApplication to POSIX file (item 1 of argv) as alias
    set destinationFolder to choose folder with prompt "选择 ACodex 的安装目录"
    tell application "Finder"
      if exists item "ACodex.app" of destinationFolder then
        display dialog "目标目录已存在 ACodex.app，是否替换？" buttons {"取消", "替换"} default button "取消" cancel button "取消" with icon caution
      end if
      duplicate sourceApplication to destinationFolder with replacing
    end tell
    display dialog "ACodex 已复制到所选目录。请从该目录打开 ACodex.app。" buttons {"完成"} default button "完成"
  on error errorMessage number errorNumber
    if errorNumber is not -128 then display alert "ACodex 安装未完成" message errorMessage as critical
  end try
end run
APPLESCRIPT
