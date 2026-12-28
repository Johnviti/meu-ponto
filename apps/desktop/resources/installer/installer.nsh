; O app grava "Iniciar com o Windows" em Run; ao desinstalar, a entrada apontaria para um arquivo ausente.
; Em atualizações o próprio app a recria na abertura, conforme a preferência.
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Meu Ponto"
!macroend
