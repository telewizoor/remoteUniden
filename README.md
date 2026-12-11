# remoteUniden
NodeJS server for remote control of Uniden UBC125XLT(and others)

Currently I'm running that on Raspberry Pi Zero 2W + UBC125XLT + USB Audio Card

# Introduction
That is in really early stage, loooks not so great but it is working!

PrintScreen of html page:
![image](https://github.com/telewizoor/remoteUniden/assets/67103591/bffc9a78-c214-478c-b5c3-2cd4c3eca3c0)

It has IceCast2 stream for audio and it allows to save last 10(configurable) recordings:
![image](https://github.com/telewizoor/remoteUniden/assets/67103591/291189db-a66e-48b2-8c06-fe4c58683f46)

# Features
1. That software is 'asking' Uniden about it's status every 250ms(configurable) and parsing the response. In case of received transmission the squelch is turned off for a minimum time *normChTimeout* but for special channels the timeout is longer(by default) - *specChTimeout*. That helps to listen weak signal transmission and avoid reception breaks. 

2. There is an option to choose priority channels. That channels will be added to configured banks at first 5 positions. Channel can be easily added to priority by clicking corresponding button near to last calls recordings.

3. Site is protected with password. You need to calculate SHA256 of your password and add it to configuration file(config/default.json). Without password you can only listen live audio and last calls.

4. Telegram bot can be activated. You need to create own Telegram bot and put the token in configuration file. Telegram bot will send a message when key word exist in last call name.

**Security:** The password hash is used as a credential. HTTP does not protect it in transit, and HTTPS alone does not address application vulnerabilities. Restrict access to trusted networks or a VPN until the application is hardened. Do not commit passwords or tokens.

## Optional: transcribe last calls

Transcription runs locally, after a recording has been merged and filtered when a
different call starts. The last call therefore remains untranscribed until the
next call. Press **Refresh recordings** to update the recording list; transcript
statuses and results then update automatically. Recordings over 60 seconds are
skipped. Only one job runs at a time; when five jobs are waiting, new jobs are
skipped. Last calls and transcripts are temporary and disappear at restart or
when the call leaves the list; saving a recording does not save its transcript.

The feature is off by default. It requires Raspberry Pi OS with systemd, a
working CPU cgroup controller, SoX (including MP3 support), and permission to
create system-wide transient scopes. The documented service runs as root.
The worker checks the cgroup v2 `cpu.max` setting before processing; if the
scope or limit is unavailable, transcription reports an error instead of
running without the CPU limit.

On the Pi, build whisper.cpp outside this repository (adjust `/home/pi` if your
username differs):

```bash
sudo apt-get install build-essential cmake
cd /home/pi
git clone https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
sh ./models/download-ggml-model.sh tiny
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release -j 1
```

In the remoteUniden repository, create `config/local.json` with the following
content, adjusting the absolute paths as needed. This local file is ignored by
Git and is merged with the defaults in `config/default.json`:

```json
{
  "transcription": {
    "enabled": true,
    "whisperPath": "/home/pi/whisper.cpp/build/bin/whisper-cli",
    "modelPath": "/home/pi/whisper.cpp/models/ggml-tiny.bin",
    "language": "auto",
    "prompt": "",
    "cpuPercent": 60,
    "timeoutSeconds": 180,
    "maxQueue": 5
  }
}
```

Restart the service and check `debug.log` and the service journal for errors:

```bash
sudo journalctl -u remote-uniden.service -n 100 --no-pager
```

`cpuPercent` is a systemd
CPU quota measured against one core: 60 means at most 60% of one core averaged
over the quota period, not 60% of all four cores. The quota covers duration
checking, conversion and Whisper, not the existing recording/merge processes.
`timeoutSeconds` covers the whole transcription job; on timeout the process
group is killed. Check the actual scope and CPU usage on the Pi with
`systemd-cgtop` and monitor available memory and recording quality while testing.

The multilingual tiny model supports automatic language detection, but it can
misidentify short or noisy AM transmissions or invent words. An optional
`prompt` can provide aviation vocabulary, but may also bias results. The upstream
project estimates roughly 273 MB RAM for tiny; actual usage and speed on a
512 MB Pi Zero 2 W must be measured, and long jobs may time out. Audio and
transcripts are available to the same web clients as last calls.

Run the focused tests on Linux with Node.js 18 or newer:

```bash
node --test test/*.test.js
```

## Optional: switch one RTL-SDR between rfscan, ACARS and VDL2

### From the Uniden page

The RTL-SDR panel is disabled by default. It controls three fixed systemd units,
never a command supplied by the browser. The Uniden password is required for
status, links and switching. Uniden itself continues running. A switch stops
all three managed RTL-SDR units before starting the selected one. It updates
only the receiver `enabled` flags in the ACARS configuration: selecting ACARS
or VDL2 enables that receiver and disables the other; selecting scanner or
Stop disables both. Frequencies, device IDs and other settings are preserved.
The panel checks service status after startup, but this is not proof of actual
reception. Use the service journal for errors.
Do not run the interactive script, a separate rfscan process, or another SDR
service simultaneously: they are not managed by the web panel.

The existing ACARS and rfscan web servers **do not use the Uniden password**.
Hiding links is not access control. Before enabling the panel, protect those
servers separately and remove any existing public Caddy routes to them. One
possible LAN-only setup using Caddy 2.8+ follows. Adapt IPs and paths; do not
expose these ports to the internet. This example uses plain HTTP: Basic Auth
credentials are readable on the network. Use a trusted LAN, or configure
HTTPS/VPN for confidentiality. The current Uniden password hash is also a
credential; keep the main site on a trusted network or VPN.

1. In `~/ACARS/config.json`, set `"http_host": "127.0.0.1"` and, if
   `query` exists, `"query": {"host": "127.0.0.1", "port": 8687}`. Set
   both receivers' `device` values to the same RTL-SDR identifier. The panel
   manages their `enabled` flags. Set ACARS frequencies
   for your location, for example `[131.525, 131.725, 131.825]` in Europe.
   The services must not both run at once.
2. Set the following in the rfscan user's `~/.config/rfscan/rfscan.conf`.
   Edit existing keys instead of adding duplicates:

   ```toml
   scan-range = ["225M-400M:25k:am"]
   sample-rate = "2.4M"
   gain = "TUNER=28"
   stream-args = "bufflen=16384,buffers=64"
   settle = 63
   local-audio = "off"
   web-gui = "127.0.0.1:7373"
   ```

3. Configure Caddy with two additional sites, using the Pi's LAN IP and a
   bcrypt hash generated interactively by `caddy hash-password`. Use the same
   password as Uniden if desired. Replace `HASH` in both blocks; never commit
   the hash. Existing Caddy sites must not proxy these backends publicly.

   ```caddyfile
   http://192.168.1.29:17373 {
       bind 192.168.1.29
       basic_auth {
           radio HASH
       }
       reverse_proxy 127.0.0.1:7373
   }
   http://192.168.1.29:18686 {
       bind 192.168.1.29
       basic_auth {
           radio HASH
       }
       reverse_proxy 127.0.0.1:8686
   }
   ```

   For ZeroTier, add its IP as another site address and `bind` address in each
   block, and use that IP in the links. Ensure the addresses exist before
   starting Caddy. Validate the complete Caddy configuration and reload it:
   `sudo caddy validate --config /etc/caddy/Caddyfile` followed by
   `sudo systemctl reload caddy`. Check your actual Caddy config path first.
   Your browser asks for username `radio` and the Caddy password when opening
   either link. Basic Auth and the Uniden password are configured separately.
4. Restart `acars-web` and `acars-query` after changing their addresses. Start
   rfscan temporarily to check its listener, stopping any active decoder first.
   Verify with `ss -lnt` that ports 7373, 8686 and 8687 listen only on `127.0.0.1`,
   and that Caddy's new ports listen only on the chosen LAN/VPN address. Also
   check that no public Caddy routes or firewall rules bypass authentication.
   If any check fails, stop the services and correct the configuration before
   proceeding.
5. rfscan's `rfscan@USER.service` must be installed. If the source installer
   did not install it, follow rfscan's service installation instructions.
   Disable automatic startup for all three decoders to prevent contention:

   ```bash
   sudo systemctl disable --now rfscan@YOUR_USER acars-decoder@acars acars-decoder@vdl2
   sudo systemctl restart acars-web acars-query
   ```

6. Merge the following into the existing ignored `config/local.json`; do not
   overwrite other settings. Replace `pi` with the rfscan service's username.
   Set URLs to the protected Caddy addresses, not the backend ports.

   ```json
   {
     "radio": {
       "enabled": true,
       "scannerUser": "pi",
       "scannerUrl": "http://192.168.1.29:17373/",
       "messagesUrl": "http://192.168.1.29:18686/"
     }
   }
   ```

   Restart `remote-uniden.service`, then enter the Uniden password and choose a
   mode or **Status / Links**. The documented Uniden service already runs as
   root; other deployments need permission to run `sudo -n systemctl` for the
   three named units and write access to the ACARS config and its directory.
   The config defaults to `ACARS/config.json` under `scannerUser`'s home
   directory; if ACARS is installed elsewhere, add the absolute path as
   `"acarsConfigPath"` inside `radio`. After changing receiver settings in
   ACARS Live, check its services: its settings page may restart both decoders.
   Diagnose failures with `journalctl -u rfscan@YOUR_USER`,
   `journalctl -u acars-decoder@acars`, or `journalctl -u acars-decoder@vdl2`.

### Terminal selector

On the Pi, `bash radio-mode.sh` switches between an installed rfscan and
[ACARS/VDL2 Live](https://github.com/egite/E-s-ACARS-Receiver-and-Display)
installed in `~/ACARS`. The script stops both decoder services before starting
the chosen mode. For ACARS, it enables the receiver in `config.json` and copies
the VDL2 device identifier to it; it does not change the configured
frequencies. Set `receivers.acars.frequencies` in `~/ACARS/config.json` for
your location (for example `[131.525, 131.725, 131.825]` in Europe).

The scanner runs in the terminal until Ctrl+C; closing SSH also stops it.
Run the script again to select a decoder. The script does not change which
services start at boot; the existing VDL2 service may restart after a reboot.
Do not enable both decoder services at boot when they share one dongle. The
scanner's web interface is on port 7373 and requires the token printed at
startup; the decoder web interface is on port 8686. Keep both on a trusted
network or VPN, not directly exposed to the internet.
The terminal selector starts rfscan on all interfaces and must not be used
with the protected web-panel setup above without changing its listen address.

# How to install on new raspberry

# Instruction for fresh Trixie Raspberry Pi Zero 2W(no desktop)

If you forward ports to the Raspberry Pi, reserve a static IP address for it in your router.

Install:
```
sudo apt-get install git
sudo apt-get install nodejs
sudo apt-get install npm
sudo apt-get install sox
sudo apt-get install libsox-fmt-mp3
sudo apt-get install icecast2
```

Configure icecast2 - remember choosen password!:
```
hostname: remoteUniden
password: password
```

Create some folder for everything:
```
mkdir Project
cd Project
```

Install darkice for audio stream:
```
sudo apt-get install darkice
mkdir darkice
cd darkice
touch darkice.cfg
touch darkice.sh
chmod +x darkice.sh
```

Edit darkice.cfg(sudo nano darkice.cfg) - change password!:
```
sudo nano darkice.cfg
```

and paste(modify password!):
```
# this section describes general aspects of the live streaming session
[general]
duration     = 0     # duration of encoding, in seconds. 0 means forever
bufferSecs   = 5     # size of internal slip buffer, in seconds
reconnect    = yes   # reconnect to the server(s) if disconnected
# this section describes the audio input that will be streamed
[input]
device          = default  # Soundcard device for the audio input
sampleRate      = 44100     # sample rate in Hz. try 11025, 22050 or 44100
bitsPerSample   = 16        # bits per sample. try 16
channel         = 1         # channels. 1 = mono, 2 = stereo
# this section describes a streaming connection to an IceCast2 server
# there may be up to 8 of these sections, named [icecast2-0] ... [icecast2-7]
[icecast2-0]
bitrateMode     = cbr       # average bit rate
format          = mp3       # format of the stream: ogg vorbis
bitrate         = 320       # bitrate of the stream sent to the server
server          = 127.0.0.1 # Icecast server on this Raspberry Pi
port            = 8000      # port of the IceCast2 server, usually 8000
password        = password       # source password to the IceCast2 server
mountPoint      = Stream.mp3  # mount point of this stream on the IceCast2 server
name            = Uniden # name of the stream
description     = Uniden Scanner connected to Raspberry # description of the stream
lowpass         = 6000
highpass        = 100
#public          = yes       advertise this stream?
```

Protect the configuration file, which contains the Icecast source password:
```
sudo chown root:root darkice.cfg
sudo chmod 600 darkice.cfg
```

Edit darkice.sh(sudo nano darkice.sh):
```
sudo nano darkice.sh
```

and paste(modify username!):
```
sudo /usr/bin/darkice -c /home/pi/Project/darkice/darkice.cfg
```

Configure audio input:
```
sudo alsamixer
```

F4 -> disable auto gain control with '.' key('MM' means turned off)

Clone this repo:
```
cd ~/Project/
git clone https://github.com/telewizoor/remoteUniden.git
cd remoteUniden
mkdir rec
mkdir saved_rec
```

Install nodejs packages:
```
npm install
```

Configure remoteUniden, place SHA256 of your password, set port to 80:
```
sudo nano config/default.json
```

The configuration file is tracked by Git. Do not commit local passwords, hashes, or Telegram tokens.

Run:
```
sudo setcap 'cap_net_bind_service=+ep' $(which node)
```

Create system service for nodejs server:
```
sudo nano /etc/systemd/system/remote-uniden.service
```

The current application uses privileged commands, so this example runs Node as root. This increases the impact of an application compromise; restrict network access until the application is updated to run without root privileges.

and paste:
```
[Unit]
Description=Remote Uniden Service
After=network.target

[Service]
Type=simple
User=pi
WorkingDirectory=/home/pi/Project/remoteUniden
ExecStart=sudo /bin/bash /home/pi/Project/remoteUniden/start.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Create system service for darkice(audio server):
```
sudo nano /etc/systemd/system/darkice-start.service
```

and paste:
```
[Unit]
Description=Darkice Service
After=network.target

[Service]
Type=simple
User=pi
WorkingDirectory=/home/pi/Project/darkice
ExecStart=/bin/bash /home/pi/Project/darkice/darkice.sh
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
```

Reload and run new services:
```
sudo systemctl daemon-reload
sudo systemctl enable darkice-start
sudo systemctl start darkice-start
sudo systemctl enable remote-uniden
sudo systemctl start remote-uniden
```

Check service status:
```
sudo systemctl status darkice-start.service
sudo systemctl status remote-uniden.service
```

If DarkIce reports a password error, check that the source password in its configuration matches the Icecast configuration. Review the service logs without sharing passwords:
```
sudo journalctl -u darkice-start.service -n 50 --no-pager
```

Change raspberry config:
```
sudo nano /boot/firmware/config.txt
```

and add to proper lines:
```
dtparam=audio=off
dtoverlay=vc4-kms-v3d,nohdmi
```

Reboot raspberry:
```
sudo reboot
```

# Configure OVH DynHost (optional)

Install the required tools, then download and review the script before installing it:
```
sudo apt update
sudo apt install bind9-host curl wget
wget https://raw.githubusercontent.com/RaspbianFrance/dyndnsovh/master/dyndns.sh -O /tmp/dyndns.sh
less /tmp/dyndns.sh
sudo install -o root -g root -m 700 /tmp/dyndns.sh /usr/local/sbin/dyndns.sh
```

Edit the installed script and set your DynHost credentials and domain. The file is readable only by root; do not share or commit it.
```
sudo nano /usr/local/sbin/dyndns.sh
```

```
DYNHOST_ID='xxx.pl-user'
DYNHOST_PASSWORD='pass'
DOMAIN_NAME='xxx.pl'
```

Run the script and check the response:
```
sudo /usr/local/sbin/dyndns.sh
```

Add a periodic call to root's crontab:
```
sudo crontab -e
```

And paste at the end:
```
*/5 * * * * /usr/local/sbin/dyndns.sh 2>&1 | logger -t dyndns
```

----------------------------------------------------------------

The following UFW rules are an example, not a complete security policy. Before enabling UFW, allow SSH from your actual management network, including VPN interfaces if needed, or you may lose access. Ports 80 and 8000 will be reachable on allowed interfaces; do not expose the application to untrusted networks without additional protection. Check IPv6 rules as well.

```
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 80
sudo ufw allow 8000
sudo ufw allow from 192.168.0.0/16 to any port 22
sudo ufw enable
```

USB problems on RPi3:
```
ls /sys/bus/usb/devices/
grep -r "1b3f" /sys/bus/usb/devices/*/idVendor 2>/dev/null
# zastąp 1-1.X właściwą ścieżką z kroku wyżej
echo -1 | sudo tee /sys/bus/usb/devices/1-1.X/power/autosuspend
echo on | sudo tee /sys/bus/usb/devices/1-1.X/power/control

cat /etc/udev/rules.d/50-usb-audio-nosuspend.rules

echo 'ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="1b3f", ATTR{idProduct}=="2008", ATTR{power/control}="on"' | sudo tee -a /etc/udev/rules.d/50-usb-audio-nosuspend.rules

sudo udevadm control --reload-rules
sudo udevadm trigger
cat /sys/bus/usb/devices/1-1.*/power/autosuspend
```

Alternatywna reguła ustawiająca autosuspend na -1:
```
ACTION=="add", SUBSYSTEM=="usb", ATTR{idVendor}=="1b3f", ATTR{idProduct}=="2008", TEST=="power/autosuspend", ATTR{power/autosuspend}="-1"
```

```
sudo udevadm control --reload-rules
sudo udevadm trigger
cat /sys/bus/usb/devices/1-1.*/power/autosuspend 2>/dev/null
```

---

### 3. Parametry kernela — bufor USB i quirki

Dodaj do `/boot/cmdline.txt` (wszystko w jednej linii!):
```
dwc_otg.fiq_fsm_enable=1 dwc_otg.fiq_fix_enable=1
```

Jeśli już są — sprawdź czy nie ma `dwc_otg.fiq_fsm_enable=0`.

Opcjonalnie, wyłącz FIQ split (czasem pomaga przy audio):
```
dwc_otg.fiq_fsm_mask=0xF
```
