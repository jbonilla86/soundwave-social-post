#!/bin/bash
# Double-click to start SoundWave Social Post on a Mac.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1

# A ready-to-run copy carries its own Node.js in runtime/, so nothing needs installing.
if [ -x "./runtime/node" ]; then
  xattr -dr com.apple.quarantine ./runtime 2>/dev/null
  NODE="./runtime/node"
elif command -v node >/dev/null 2>&1; then
  NODE="node"
else
  echo ""
  echo "SoundWave Social Post needs Node.js, which isn't installed on this Mac."
  echo "Opening nodejs.org: download the LTS installer, run it, then double-click this file again."
  open "https://nodejs.org/en/download"
  echo ""
  read -n 1 -s -r -p "Press any key to close this window."
  exit 1
fi

"$NODE" --disable-warning=ExperimentalWarning launch.js
status=$?
if [ $status -ne 0 ]; then
  echo ""
  read -n 1 -s -r -p "SoundWave stopped with an error (see above). Press any key to close this window."
fi
