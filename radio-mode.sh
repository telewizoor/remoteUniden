#!/usr/bin/env bash
set -euo pipefail

CONFIG="$HOME/ACARS/config.json"

echo "Select a mode for the RTL-SDR:"
echo "  1) Military airband scanner (rfscan)"
echo "  2) Classic ACARS"
echo "  3) VDL2"
echo "  0) Exit"
read -r -p "Choice: " choice

case "$choice" in
    0) exit 0 ;;
    1)
        if ! command -v rfscan >/dev/null 2>&1; then
            echo "rfscan not found. Install it first." >&2
            exit 1
        fi
        ;;
    2|3)
        if [[ ! -f "$CONFIG" ]]; then
            echo "Configuration not found: $CONFIG" >&2
            exit 1
        fi
        ;;
    *)
        echo "Invalid choice." >&2
        exit 1
        ;;
esac

sudo systemctl stop acars-decoder@acars acars-decoder@vdl2

case "$choice" in
    1)
        echo "The scanner runs in this terminal. Press Ctrl+C to stop it."
        exec rfscan \
            --device driver=rtlsdr \
            --scan-range 225M-400M:25k:am \
            --sample-rate 2.4M \
            --gain "TUNER=28" \
            --stream-args "bufflen=16384,buffers=64" \
            --settle 63 \
            --local-audio off \
            --web-gui 0.0.0.0:7373
        ;;
    2|3)
        if [[ "$choice" == 2 ]]; then
            mode=acars
        else
            mode=vdl2
        fi

        python3 - "$CONFIG" "$mode" <<'PY'
import json
import os
import stat
import sys
import tempfile

path, mode = sys.argv[1:]
with open(path, encoding="utf-8") as file:
    config = json.load(file)
receivers = config["receivers"]
receiver = receivers[mode]
if receiver.get("sdr", "rtlsdr") != "rtlsdr":
    sys.exit(f"receivers.{mode}.sdr must be set to rtlsdr")
if mode == "acars":
    receiver["device"] = receivers["vdl2"]["device"]
receiver["enabled"] = True
if not receiver.get("frequencies"):
    sys.exit(f"No frequencies in receivers.{mode}.frequencies")
print(f"{mode}: RTL-SDR {receiver['device']}, frequencies {receiver['frequencies']} MHz")
file_mode = stat.S_IMODE(os.stat(path).st_mode)
with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8",
                                 dir=os.path.dirname(path), delete=False) as file:
    temporary_path = file.name
    try:
        json.dump(config, file, indent=2, ensure_ascii=False)
        file.write("\n")
        os.chmod(temporary_path, file_mode)
    except Exception:
        os.unlink(temporary_path)
        raise
try:
    os.replace(temporary_path, path)
except OSError:
    os.unlink(temporary_path)
    raise
PY
        sudo systemctl restart acars-web
        sudo systemctl start "acars-decoder@$mode"
        sleep 2
        if ! systemctl is-active --quiet "acars-decoder@$mode"; then
            echo "The decoder did not start. Check the log:" >&2
            echo "journalctl -u acars-decoder@$mode -n 50 --no-pager" >&2
            exit 1
        fi
        echo "Started $mode. Web page: http://PI_ADDRESS:8686/"
        echo "Log: journalctl -u acars-decoder@$mode -n 50 --no-pager"
        ;;
esac
