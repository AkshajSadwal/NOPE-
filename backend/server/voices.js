import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { EVENT_SPIN_VOICE } from "../game/settings.js";
import legacy from "../game/event-copy.json" with { type: "json" };

const eliminationFiles = [
  "Noone died", "when someone eliminated", "When a single player get eliminated",
  "Two player eliminated in same round",
];
const nameKey = (name) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const mpeg1Rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const lowerRates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

// Read the sample counts and sample rates from the MPEG Layer III headers.
// Walking frames also works for variable bitrate files and files without Xing tags.
export function mp3DurationMs(bytes) {
  let offset = 0;
  if (bytes.length >= 10 && bytes.toString("ascii", 0, 3) === "ID3") {
    const size = bytes.subarray(6, 10).reduce((value, byte) => value * 128 + (byte & 127), 0);
    offset = 10 + size + (bytes[5] & 16 ? 10 : 0);
  }
  let duration = 0;
  while (offset + 4 <= bytes.length) {
    if (bytes.length - offset === 128 && bytes.toString("ascii", offset, offset + 3) === "TAG") break;
    const header = bytes.readUInt32BE(offset);
    const version = (header >>> 19) & 3;
    const rateIndex = (header >>> 10) & 3;
    const bitrate = (version === 3 ? mpeg1Rates : lowerRates)[(header >>> 12) & 15];
    if (header >>> 21 !== 2047 || ((header >>> 17) & 3) !== 1 || version === 1 || rateIndex === 3 || !bitrate) {
      throw new Error("Invalid or unsupported MP3 frame at byte " + offset);
    }
    const sampleRate = [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const samples = version === 3 ? 1152 : 576;
    offset += Math.floor(samples / 8 * bitrate * 1000 / sampleRate) + ((header >>> 9) & 1);
    if (offset > bytes.length) throw new Error("Truncated MP3 frame");
    duration += samples / sampleRate;
  }
  if (!duration) throw new Error("No MP3 frames");
  return Math.round(duration * 1000);
}

export function loadVoices(events, directory = fileURLToPath(new URL("../data/voices/", import.meta.url))) {
  const expected = new Map([...legacy.events, ...events].map(({ id, title }) => [nameKey(title), "event-" + id]));
  eliminationFiles.forEach((title, index) => expected.set(nameKey(title), "elimination-" + index));
  expected.set(nameKey(EVENT_SPIN_VOICE), EVENT_SPIN_VOICE);
  let files;
  try { files = readdirSync(directory, { withFileTypes: true }); }
  catch (error) { if (error.code !== "ENOENT") throw error; files = []; }
  const assets = new Map();
  const unmatched = [];
  for (const file of files) {
    if (!file.isFile() || !/\.mp3$/iu.test(file.name)) continue;
    const id = expected.get(nameKey(file.name.slice(0, -4)));
    if (!id) { unmatched.push(file.name); continue; }
    const path = join(directory, file.name);
    if (assets.has(id)) throw new Error("Multiple voices match " + id);
    const bytes = readFileSync(path);
    try {
      assets.set(id, { path, size: bytes.length, url: "/voices/" + id + ".mp3", durationMs: mp3DurationMs(bytes) });
    } catch (error) {
      throw new Error(file.name + ": " + error.message, { cause: error });
    }
  }
  const missing = [...new Set(expected.values())].filter((id) => !assets.has(id));
  return {
    unmatched, missing,
    get(id) {
      const asset = assets.get(id);
      return asset ? { url: asset.url, durationMs: asset.durationMs } : null;
    },
    serve(request, response) {
      const match = /^\/voices\/([a-z0-9-]+)\.mp3$/u.exec(request.url?.split("?")[0]);
      const asset = match && assets.get(match[1]);
      if (!asset || !["GET", "HEAD"].includes(request.method)) return false;
      const headers = {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "public, max-age=3600",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "Accept-Ranges": "bytes",
      };
      const range = /^bytes=(\d*)-(\d*)$/u.exec(request.headers.range ?? "");
      let start = 0, end = asset.size - 1;
      if (range && (range[1] || range[2])) {
        if (range[1]) {
          start = Number(range[1]);
          if (range[2]) end = Math.min(end, Number(range[2]));
        } else start = Math.max(0, asset.size - Number(range[2]));
        if (start > end) {
          response.writeHead(416, { ...headers, "Content-Range": "bytes */" + asset.size }).end();
          return true;
        }
        headers["Content-Range"] = `bytes ${start}-${end}/${asset.size}`;
      }
      response.writeHead(headers["Content-Range"] ? 206 : 200, { ...headers, "Content-Length": end - start + 1 });
      if (request.method === "HEAD") response.end();
      else {
        const stream = createReadStream(asset.path, { start, end });
        stream.on("error", () => response.destroy());
        response.on("close", () => stream.destroy());
        stream.pipe(response);
      }
      return true;
    },
  };
}
