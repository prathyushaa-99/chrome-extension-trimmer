# YT Clip Trimmer — Chrome Extension

Watch any YouTube video and pick a **Start Time** and **End Time** right beside the video player — no need to download the full 1-hour video just to keep a 15-minute segment!

## Features
- **Docked Side Panel beside YouTube**: Opens right next to the video player (or click **⧉** to float & drag it anywhere, including in Theater mode).
- **Interactive Dual-Range Timeline Slider**: Drag the start/end handles, slide the entire selected range, or click to seek while watching.
- **Exact Time Controls**: Type `MM:SS` or `HH:MM:SS`, use `−` / `+` 1-second buttons, or click **Use Current** to grab the exact timestamp while watching.
- **Preview & Loop Mode**: Play only your selected segment, or turn on **Loop** to replay that part continuously.
- **Download Only the Selected Part**:
  1. **Record & Download Clip (`.webm`)**: Built directly into the extension using `video.captureStream()` + `MediaRecorder` — records the exact segment in real time straight from the player.
  2. **Instant HD Download (`yt-dlp` command)**: One-click copy of the exact `--download-sections` command that downloads *only* that segment in MP4 without downloading the full video.
- **Saved Clips Library**: Save multiple favorite segments per video with custom labels and jump back to them anytime (stored locally in `chrome.storage.local`).
- **Auto Dark & Light Theme**: Matches YouTube's dark or light theme automatically.

## How to Install in Chrome Developer Mode
1. Download/extract **`youtube-clip-trimmer.zip`** so you have the `youtube-clip-trimmer` folder.
2. Open Chrome and go to `chrome://extensions/`.
3. Turn ON **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked**.
5. Select the extracted **`youtube-clip-trimmer`** folder (the folder that contains `manifest.json`).
6. Open any YouTube video — the **YT Clip Trimmer** panel appears right beside the video!

## Technologies Used

- HTML5
- CSS3
- JavaScript
- Chrome Extension APIs
- MediaRecorder API

## Project Purpose

This project was developed to make YouTube video clipping easier by allowing users to select specific video segments and download only the required portion instead of the entire video.

## Developer

Kampati Prathyusha

> **Note:** Chrome's Developer Mode "Load unpacked" loads the unzipped folder. The `.zip` file is provided so you can easily keep, share, or upload the packaged extension.
