# midi-relay

![License](https://img.shields.io/badge/license-MIT-blue)
![Node](https://img.shields.io/badge/node-%3E%3D18-green)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![MIDI](https://img.shields.io/badge/protocol-MIDI-orange)

**MIDI over HTTP --- simple, powerful, and production-ready.**

`midi-relay` allows you to send and receive MIDI messages across a
network using JSON-based HTTP requests. It is designed for automation,
control systems, live production environments, and integration with
tools like Bitfocus Companion.

---

## 🚀 Why midi-relay?

- Trigger MIDI from HTTP requests
- Integrate with control systems and automation platforms
- Deploy as a desktop utility or rack-mounted headless service
- Lightweight and reliable
- Built for real-world production environments

Created by **Joseph Adams**\
MIT Licensed\
More projects: https://www.josephadams.dev

---

# ✨ Features

- Send MIDI messages via HTTP POST (JSON payload)
- Receive incoming MIDI and trigger automation
- Cross-network / cross-subnet support
- Bitfocus Companion friendly
- Desktop app (macOS / Windows)
- Headless Linux service (ideal for Raspberry Pi)

---

# 🖥 Desktop Installation (macOS / Windows)

1.  Download the latest release:
    https://github.com/josephdadams/midi-relay/releases
2.  Launch the application
3.  MIDI ports scan automatically on startup
4.  HTTP server runs on port `4000` (default)

That's it.

---

# 🍓 Raspberry Pi / Linux Installation (Headless Mode)

For rack deployments, automation servers, and embedded systems, run
`midi-relay` as a system service.

## One-Line Installer

Run this directly on your Raspberry Pi:

```bash
curl -fsSL https://raw.githubusercontent.com/josephdadams/midi-relay/main/install.sh | bash
```

The installer will:

- Install Node.js (ARM64)
- Install required system libraries (ALSA)
- Clone the repository into `/opt/midi-relay`
- Build native MIDI modules correctly for ARM
- Create a dedicated `midi` system user
- Install and enable a systemd service
- Configure automatic startup on boot

---

## 🔍 Service Management

Check service status:

```bash
sudo systemctl status midi-relay
```

View live logs:

```bash
journalctl -u midi-relay -f
```

The service automatically restarts if it crashes.

---

# 🧪 Development Mode

For development or testing:

```bash
git clone https://github.com/josephdadams/midi-relay.git
cd midi-relay
yarn install
node index.js
```

On macOS / Windows (Electron GUI):

```bash
yarn start
```

Run the tests (Node 20 or newer, no MIDI devices needed):

```bash
yarn test
```

---

# 📡 API Example

Send MIDI via HTTP POST to `http://localhost:4000/sendmidi`:

```json
{
	"midiport": "IAC Driver Bus 1",
	"midicommand": "noteon",
	"channel": 0,
	"note": 60,
	"velocity": 127
}
```

Use one of the MIDI output names for `midiport`. They are listed in the app's `MIDI Outputs` menu and at
`http://localhost:4000/midi_outputs`. Channels are zero-based, so `0` is MIDI channel 1.

Full documentation:

📘 See `api.md`

---

# 🔀 Sending MIDI to Software on the Same Computer

midi-relay sends to the MIDI output ports that already exist on its computer. It does not appear as a MIDI device that
other software can receive from. To reach a program on the same computer (a lighting controller, a DAW, etc.), use a
virtual MIDI cable: midi-relay sends into one end and the program listens to the other.

**Windows**

1.  Install [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) and add a port, e.g. `loopMIDI Port`
2.  In midi-relay's tray menu, choose `Rescan for MIDI Ports`
3.  Send to the loopMIDI port, using its name from the `MIDI Outputs` menu, or pick it from the port list in the
    Companion module
4.  In the receiving program, select the loopMIDI port as its MIDI **input**

For example, with Companion on PC 1, and midi-relay and MyDMX on PC 2: install loopMIDI on PC 2, point the Companion
module at PC 2's IP address, choose the loopMIDI port in the Companion action, and select the same port as the MIDI input
in MyDMX. rtpMIDI is not needed, because midi-relay already carries the message over the network.

**macOS**

Use the built-in IAC Driver: open `Audio MIDI Setup`, show the MIDI Studio, double-click `IAC Driver` and turn on
`Device is online`. Send to `IAC Driver Bus 1` and select it as the input in the receiving program.

The `midi-relay` port on macOS and Linux is for the other direction: other software can send MIDI _to_ it to fire
midi-relay's triggers.

---

# 🎛 Using a MIDI Controller with Bitfocus Companion

There are two ways to press Companion buttons from a MIDI controller.

**As a surface.** In the Companion module's settings, turn on `Use MIDI Feedback`, then
`Use MIDI Feedback as a Companion Satellite Surface`. Notes
map to buttons in order, 8 per row, starting at `Note Offset`. Like any Companion surface, it shows **one page at a
time**, so higher notes move down to more rows of the current page and never on to the next page.

- `How many keys to use as buttons` defaults to 32 (4 rows). For an 8x8 controller, set it to 64, and make sure
  Companion's grid size has at least 8 rows.
- To reach another page, give a button on each page the Companion action `Surface: Set to page` or
  `Surface: Increment page number`.

**With triggers.** To give each note a fixed button on any page, open midi-relay's trigger settings and add a trigger per
note with the action type `HTTP GET/POST`:

- URL: `http://<companion-ip>:8000/api/location/<page>/<row>/<column>/press` (rows and columns start at 0)
- JSON Data: `{"hello":"hello"}`. Companion expects a POST request, and midi-relay only sends one when this is filled in.

If you use triggers for notes that are also part of the surface, both will press a button.

---

# 🔁 Starting midi-relay from a Script (Windows)

Use `start`, so midi-relay runs separately from the script. Otherwise it stops when the script's window closes:

```bat
taskkill /im midi-relay.exe /t /f
timeout 10
start "" "%LOCALAPPDATA%\Programs\midi-relay\midi-relay.exe"
```

---

# 🛠 Deployment Use Cases

- Church AVL control systems
- Companion integrations
- Remote MIDI triggering
- Automation servers
- Network-controlled hardware
- Rack-mounted MIDI appliances

---

# 📄 License

MIT License © Joseph Adams
