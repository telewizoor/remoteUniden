#!/bin/bash
set -eu

audio=$1
whisper=$2
model=$3
language=$4
prompt=$5
tmp=$6
cpu_limit=$7

cgroup=$(cat /proc/self/cgroup | awk -F: '$1 == "0" { print $3 }')
if [ -z "$cgroup" ] || ! quota=$(cat "/sys/fs/cgroup${cgroup}/cpu.max" 2>/dev/null); then
  echo "CPU cgroup limit is unavailable" >&2
  exit 1
fi
if ! echo "$quota" | awk -v limit="$cpu_limit" \
  'NF == 2 && $1 ~ /^[0-9]+$/ && $2 ~ /^[0-9]+$/ && $2 > 0 { ok = ($1 / $2 <= limit / 100 + 0.000001) } END { exit !ok }'; then
  echo "CPU cgroup limit is not enforced: $quota" >&2
  exit 1
fi

if ! duration=$(soxi -D "$audio"); then
  echo "Could not read audio duration" >&2
  exit 1
fi
if ! awk -v duration="$duration" 'BEGIN { exit !(duration ~ /^[0-9]+([.][0-9]+)?$/) }'; then
  echo "Invalid audio duration: $duration" >&2
  exit 1
fi
if ! awk -v duration="$duration" 'BEGIN { exit !(duration > 60) }'; then
  :
else
  exit 10
fi

if ! sox "$audio" -r 16000 -c 1 -b 16 "$tmp/audio.wav"; then
  echo "Audio conversion failed" >&2
  exit 1
fi
if ! "$whisper" -m "$model" -f "$tmp/audio.wav" -l "$language" -t 1 \
  --prompt "$prompt" -otxt -of "$tmp/result" > /dev/null; then
  echo "Whisper failed" >&2
  exit 1
fi
cat "$tmp/result.txt"
