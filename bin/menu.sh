#!/bin/zsh
# <swiftbar.hideAbout>true</swiftbar.hideAbout><swiftbar.hideRunInTerminal>true</swiftbar.hideRunInTerminal><swiftbar.hideLastUpdated>true</swiftbar.hideLastUpdated><swiftbar.hideDisappear>true</swiftbar.hideDisappear><swiftbar.refreshOnOpen>true</swiftbar.refreshOnOpen>
# Menú de Jarvis en la barra de arriba. Lo instala bin/instalar.
DIR=__DIR__; J="$DIR/bin/jarvis"; IMG=$(<"$DIR/data/menu.b64")
e=$(curl -sf --max-time 1 http://localhost:4747/estado)
n=$(print -r -- "${e:-[]}" | /usr/bin/jq '[.[]|select(.status=="espera" or .status=="confianza")]|length')
w=$(print -r -- "${e:-[]}" | /usr/bin/jq '[.[]|select(.status=="trabajando")]|length')
t=""; ((n)) && t+="⚠️$n"; ((w)) && t+=" ⏳$w"
echo "$t | image=$IMG"; echo "---"
echo "Abrir Jarvis | bash=$J terminal=false shortcut=CTRL+OPTION+J"
if [[ -n $e ]]; then
  echo "---"
  print -r -- "$e" | /usr/bin/jq -r --arg j "$J" '.[]|select(.id!="jarvis")|({espera:"⚠️",confianza:"⚠️",trabajando:"⏳",error:"❌"}[.status]//"✅")+" "+((.name+" — "+.project)|gsub("[|\n]";" "))+" | bash="+$j+" param1=ir param2="+.id+" terminal=false"'
  echo "---"; echo "Apagar Jarvis (corta lo que esté en curso) | bash=$J param1=parar terminal=false refresh=true"
fi
