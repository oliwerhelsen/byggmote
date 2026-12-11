#!/usr/bin/env bash
# Puts the engine and what it runs into app/engine-bundle/, which the installer carries as resources/engine:
#
#   python/   a standalone Python (python-build-standalone, through uv) with the engine and its locked packages in it
#   bin/      ffmpeg and ffprobe, and llama-server on Windows and Linux, each a pinned build checked by its checksum
#   models/   the Mac's speaker model, from this repo's models release (checksummed)
#
# Nothing is expected on the user's path: the app starts this Python and puts bin/ first on the engine's PATH.
# Run from app/ with uv on the path, in CI (.github/workflows/release.yml) or on a developer's computer.
set -euo pipefail

cd "$(dirname "$0")/.."
OUT=engine-bundle
DL=engine-bundle-downloads
ENGINE=../engine
PYTHON=3.12

# Pinned builds. A new one is a change here, with its checksum, checked like code.
LLAMA=b12590
# BtbN keeps a daily build for about two weeks and the last one of each month for good: pin a month-end build.
FFMPEG_BTBN=https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45
FFMPEG_BTBN_NAME=ffmpeg-n9.1-7-gb19b76de55
FFMPEG_MAC=https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1

case "$(uname -s)" in
  Linux) OS=linux ;;
  Darwin) OS=mac ;;
  MINGW* | MSYS* | CYGWIN*) OS=windows ;;
  *) echo "unknown system: $(uname -s)" >&2; exit 1 ;;
esac

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

# fetch URL FILE SHA256: once into the downloads folder, and refused when the checksum differs.
fetch() {
  [ -f "$DL/$2" ] || curl -sSfL -o "$DL/$2" "$1"
  local got
  got=$(sha "$DL/$2")
  if [ "$got" != "$3" ]; then
    echo "$2: checksum $got, expected $3" >&2
    rm -f "$DL/$2"
    exit 1
  fi
}

# unpack ZIP DIR. Git Bash on GitHub's Windows runners no longer has unzip; 7-Zip is on that image.
unpack() {
  if command -v unzip >/dev/null; then unzip -q -o "$1" -d "$2"; else 7z x -y -bd -o"$2" "$1" >/dev/null; fi
}

rm -rf "$OUT"
mkdir -p "$OUT/bin" "$OUT/licenses" "$DL"

# Python and the engine. uv's managed Python is relocatable, so it runs from wherever the installer puts it.
uv python install "$PYTHON" --install-dir "$OUT/python-root" --no-bin
# cpython-3.12.N-…, not the cpython-3.12-… link uv puts next to it
root=$(ls -d "$OUT"/python-root/cpython-"$PYTHON".*)
mv "$root" "$OUT/python"
rm -rf "$OUT/python-root"
if [ "$OS" = windows ]; then PY="$OUT/python/python.exe"; else PY="$OUT/python/bin/python3"; fi
extra=()
[ "$OS" = mac ] && extra=(--extra local-model) # MLX's language model, the Mac's default
uv export --project "$ENGINE" --locked --no-dev --no-emit-project --no-hashes "${extra[@]}" -o "$DL/requirements.txt" >/dev/null
uv pip install --python "$PY" --break-system-packages --link-mode copy --compile-bytecode -r "$DL/requirements.txt"
uv pip install --python "$PY" --break-system-packages --link-mode copy --compile-bytecode --no-deps "$ENGINE"
"$PY" -m byggmote version

# ffmpeg and ffprobe. LGPL builds on Windows and Linux; the Mac's are GPL builds (NOTICE.md).
case "$OS" in
  windows)
    fetch "$FFMPEG_BTBN/$FFMPEG_BTBN_NAME-win64-lgpl-9.1.zip" ffmpeg-win.zip b6542fbb6d391bab3c52f77210e2403b3804b90241c3099f8497d8f4ca772536
    unpack "$DL/ffmpeg-win.zip" "$DL"
    cp "$DL/$FFMPEG_BTBN_NAME-win64-lgpl-9.1/bin/"{ffmpeg,ffprobe}.exe "$OUT/bin/"
    cp "$DL/$FFMPEG_BTBN_NAME-win64-lgpl-9.1/LICENSE.txt" "$OUT/licenses/ffmpeg.txt"
    ;;
  linux)
    fetch "$FFMPEG_BTBN/$FFMPEG_BTBN_NAME-linux64-lgpl-9.1.tar.xz" ffmpeg-linux.tar.xz bf268ec74d429d326b1aabcce78012d463f383ada0a2d1c438f9343a753cb1d6
    tar -xJf "$DL/ffmpeg-linux.tar.xz" -C "$DL"
    cp "$DL/$FFMPEG_BTBN_NAME-linux64-lgpl-9.1/bin/"{ffmpeg,ffprobe} "$OUT/bin/"
    cp "$DL/$FFMPEG_BTBN_NAME-linux64-lgpl-9.1/LICENSE.txt" "$OUT/licenses/ffmpeg.txt"
    ;;
  mac)
    fetch "$FFMPEG_MAC/ffmpeg.zip" ffmpeg-mac.zip 1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1
    fetch "$FFMPEG_MAC/ffprobe.zip" ffprobe-mac.zip 6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd
    unpack "$DL/ffmpeg-mac.zip" "$OUT/bin"
    unpack "$DL/ffprobe-mac.zip" "$OUT/bin"
    printf 'ffmpeg and ffprobe built by Martin Riedl (https://ffmpeg.martin-riedl.de), GPL 3.0.\nSource: https://ffmpeg.org/download.html\n' >"$OUT/licenses/ffmpeg.txt"
    ;;
esac

# llama.cpp's server for the language model on Windows and Linux, the same build the tests run (test.yml).
case "$OS" in
  windows)
    fetch "https://github.com/ggml-org/llama.cpp/releases/download/$LLAMA/llama-$LLAMA-bin-win-cpu-x64.zip" llama-win.zip e895687489ceed01770fd5101ac377ad77ed41b5b2b7dafc8e1e1bfca613ba62
    mkdir -p "$OUT/bin/llama" && unpack "$DL/llama-win.zip" "$OUT/bin/llama"
    ;;
  linux)
    fetch "https://github.com/ggml-org/llama.cpp/releases/download/$LLAMA/llama-$LLAMA-bin-ubuntu-x64.tar.gz" llama-linux.tar.gz 1d3496a307edd845e206e7265c132f4229a9fdcd2113da677819b18bebf5abbd
    mkdir -p "$OUT/bin/llama" && tar -xzf "$DL/llama-linux.tar.gz" -C "$OUT/bin/llama"
    ;;
esac
if [ "$OS" != mac ]; then
  server=$(find "$OUT/bin/llama" -name 'llama-server*' -type f | head -1)
  [ -n "$server" ] || { echo "no llama-server in the build" >&2; exit 1; }
  curl -sSfL -o "$OUT/licenses/llama.cpp.txt" "https://raw.githubusercontent.com/ggml-org/llama.cpp/$LLAMA/LICENSE"
fi

# The Mac's speaker model: from the development checkout, else the copy on this repo's own release (CC BY 4.0, redistributed
# unmodified, with its attribution inside), checked against its checksum. No Hugging Face account or token is needed.
SPEAKER_MODEL=https://github.com/oliwerhelsen/byggmote/releases/download/models-pyannote-community-1/pyannote-community-1.tar.gz
SPEAKER_MODEL_SHA=bc675caec6b731125fab6d07b25bbbabc8365be845377049bfa236121347acaf
if [ "$OS" = mac ]; then
  mkdir -p "$OUT/models"
  if [ -d "$ENGINE/models/pyannote-community-1" ]; then
    cp -R "$ENGINE/models/pyannote-community-1" "$OUT/models/"
  else
    fetch "$SPEAKER_MODEL" pyannote-community-1.tar.gz "$SPEAKER_MODEL_SHA"
    tar -xzf "$DL/pyannote-community-1.tar.gz" -C "$OUT/models"
  fi
  [ -f "$OUT/models/pyannote-community-1/config.yaml" ] || { echo "the Mac's speaker model is missing" >&2; exit 1; }
fi

"$OUT/bin/ffmpeg" -version | head -1
du -sh "$OUT"
