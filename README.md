# dobot-forge

> **Disclaimer:** `dobot-forge` is an unofficial open-source tool and is **not affiliated with, endorsed by, or sponsored by Shenzhen Yuejiang Technology Co., Ltd. (Dobot)**. Use hardware motion and laser features at your own risk with appropriate laser safety glasses.

Native desktop controller for the **Dobot Magician** robotic arm targeting Linux (**ALT Linux**, packaged as an AppImage via GitHub Actions), built with **Tauri v2 + Rust + React + TypeScript + Tailwind CSS**.

## Key Features

- **Native Dobot Communication Protocol v1.1.5 (Rust):** Strict binary frame codec (`0xAA 0xAA` sync, checksum validation, stream resynchronization), zero C++ SDK / DLL dependencies.
- **Transport Abstraction & Mock Mode:** `SerialTransport` (115200 8N1) and `MockTransport` (in-memory virtual arm with smooth interpolation, queue index tracking, laser/PWM state, and E-STOP).
- **Sliding-Window Queue Streamer:** Keeps ~18 commands in flight inside the controller's ~32-command buffer while polling `GetQueuedCmdCurrentIndex` (ID 246).
- **Safety E-STOP (`Space`):** Immediately aborts the queue worker and dispatches `QueuedCmdForceStopExec` (242), `QueuedCmdClear` (245), `SetJOGCmd` stop (73), `SetEndEffectorLaser(0,0)` (61), and `SetIOPWM` duty `0` (132).
- **Fast Vector Engine:** SVG (`path`, `line`, `rect`, `circle`, `ellipse`, `polyline`, `polygon`, nested `transform`) and 2D G-code (`G0`/`G1`/`M3`/`M5`) import, adaptive curve flattening, nearest-neighbor path optimization with contour reversal, and scanline **Hatch Fill** for closed contours.
- **Interactive 2D CAD Workspace:** Dobot horseshoe envelope (`135..320 mm`, `±90°`), zoom/pan, drag/scale/rotate transforms, real-time red out-of-bounds validation, live toolhead reticle, and execution progress highlighting.
- **TX/RX Packet Monitor:** Collapsible bottom console logging raw hex frames, command IDs, names, and queue flags.
- **Firmware / 3D Staging View:** Detects `avrdude` availability in `PATH` as groundwork for future ATmega2560 / Marlin `.hex` flashing.

## Running AppImage on ALT Linux

```bash
chmod +x dobot-forge_*.AppImage
./dobot-forge_*.AppImage
```

If FUSE is not available or mounting fails:

```bash
./dobot-forge_*.AppImage --appimage-extract-and-run
```

If WebKitGTK shows a blank window or graphics errors on Wayland / NVIDIA:

```bash
WEBKIT_DISABLE_DMABUF_RENDERER=1 ./dobot-forge_*.AppImage
```

### Linux Serial Port Permissions

If opening `/dev/ttyUSB0` or `/dev/ttyACM0` returns `PermissionDenied`:

```bash
# Quick temporary test:
sudo chmod 666 /dev/ttyUSB0

# Permanent fix (re-login required):
sudo usermod -aG uucp,dialout $USER
```

## Development & Verification

```bash
npm ci
npx tsc --noEmit
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Building the Linux AppImage locally:

```bash
APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=true npx tauri build --bundles appimage
```

## License

MIT
