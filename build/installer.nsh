!macro customInstall
  Push $0
  FileOpen $0 "$INSTDIR\resources\ta7ady-installed.flag" w
  FileWrite $0 "installed"
  FileClose $0
  Pop $0
!macroend
