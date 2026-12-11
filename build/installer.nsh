; 安装器为 perMachine，复用安装时的 UAC，不再让应用首次使用时单独申请安装。
!macro customInstall
  ; 隔离环境配置可能耗时，显示详细阶段，避免用户把等待误认为卡死。
  SetDetailsView show
  DetailPrint "正在配置 ACodex 终端隔离环境…"
  nsExec::ExecToStack '"$INSTDIR\resources\sandbox\srt-win.exe" install'
  Pop $0
  Pop $1
  ${If} $0 != 0
    DetailPrint "沙箱初始化失败（$0）：$1"
    SetErrorLevel 1
    IfSilent +2
    MessageBox MB_OK|MB_ICONSTOP "终端隔离环境初始化失败（$0）。请重新运行安装程序进行修复。应用不会绕过沙箱执行命令。"
    Abort
  ${EndIf}
!macroend
