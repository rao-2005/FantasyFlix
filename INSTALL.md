# Installing FantasyFlix

FantasyFlix is not signed with a paid developer certificate yet, so Mac, Windows and some Linux
systems show a warning the first time it opens. That is expected and safe to continue. You only do
this once per machine.

| System | File to download |
| --- | --- |
| macOS, Apple Silicon (M1/M2/M3/M4) | `FantasyFlix-<version>-mac-arm64.dmg` |
| macOS, Intel | `FantasyFlix-<version>-mac-x64.dmg` |
| Windows (installer) | `FantasyFlix-Setup-<version>.exe` |
| Windows (no install) | `FantasyFlix-Portable.exe` |
| Linux, 64-bit x86 | `FantasyFlix-linux-x86_64.AppImage` |
| Linux, ARM64 | `FantasyFlix-linux-arm64.AppImage` |

Not sure which Mac you have? Apple menu > About This Mac. "Chip: Apple M..." is Apple Silicon;
"Processor: Intel..." is Intel.

---

## macOS

1. Open the `.dmg` and drag **FantasyFlix** onto **Applications**.
2. Open FantasyFlix from Applications. If macOS refuses, click **Done** (not "Move to Trash").
3. **macOS Sequoia (15) and later:** open **System Settings > Privacy & Security**, scroll to the
   very bottom, find *"FantasyFlix" was blocked to protect your Mac*, click **Open Anyway**, then
   enter your password or use Touch ID, and click **Open**.
   **macOS Sonoma (14) and earlier:** in Applications, right-click FantasyFlix, choose **Open**,
   then **Open** again.

If it says the app is **"damaged and can't be opened"**, open Terminal and run:

```
xattr -cr /Applications/FantasyFlix.app
```

then open the app again.

---

## Windows

1. Run `FantasyFlix-Setup-<version>.exe` (or `FantasyFlix-Portable.exe`).
2. If a blue **"Windows protected your PC"** window appears, click **More info**, then
   **Run anyway**.
3. If your browser warns about the download, choose **Keep** (Edge: `...` > **Keep** > **Keep
   anyway**; Chrome: the arrow next to the file > **Keep**).
4. If Windows Security removes the file, open **Windows Security > Virus & threat protection >
   Protection history**, select the entry, and choose **Actions > Allow on device**. Then run it
   again.

The installer asks whether to create a desktop shortcut. The portable version needs no
installation: keep it anywhere and run it.

---

## Linux

**AppImage** (recommended):

```
chmod +x FantasyFlix-*.AppImage
./FantasyFlix-*.AppImage
```

Or, in your file manager: right-click the file > **Properties > Permissions > Allow executing file
as a program**, then double-click it.

If it does not start:

- **"dlopen(): error loading libfuse.so.2"** (Ubuntu 22.04 and newer): install FUSE 2, then try
  again:
  `sudo apt install libfuse2` (Ubuntu 24.04: `libfuse2t64`), or run without FUSE:
  `./FantasyFlix-*.AppImage --appimage-extract-and-run`
- **A sandbox error** (common on Ubuntu 24.04, which restricts the browser sandbox): run it with
  `./FantasyFlix-*.AppImage --no-sandbox`.

**tar.gz** (no AppImage support needed):

```
tar -xzf FantasyFlix-*-linux-*.tar.gz
cd FantasyFlix-*
./fantasyflix
```

The app prints nothing in the terminal. To see its output when troubleshooting, start it with
`FANTASYFLIX_LOGS=1 ./fantasyflix`.

---

## Still stuck?

Tell us your system and the exact message you see: open an issue at
https://github.com/rao-2005/FantasyFlix-Releases/issues
