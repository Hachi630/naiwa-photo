// 看懂照片：物体识别（EfficientDet-Lite0）+ 语义分割（DeepLab v3）
// 两个模型和运行库在用户浏览器里跑，不调用任何识别接口。
// 文件放在本站，同时从 npmmirror / jsDelivr 镜像下载，哪个快用哪个（国内访问 github.io 很慢）。

import { ObjectDetector, ImageSegmenter } from "../vendor/mediapipe/vision_bundle.mjs";

const BASE = new URL("..", import.meta.url).href;
const INPUT_SIDE = 640; // 送进模型的图最长边

// 物体识别的类别 → 分割模型里对应的类别（有分割才能做遮挡）
export const SEG_OF = {
  person: "person",
  couch: "sofa",
  chair: "chair",
  "dining table": "dining table",
  tv: "tv",
  laptop: "tv",
  bottle: "bottle",
  "potted plant": "potted plant",
  cat: "cat",
  dog: "dog",
  car: "car",
  bus: "bus",
  bicycle: "bicycle",
  motorcycle: "motorbike",
  bird: "bird",
  horse: "horse",
  train: "train",
  boat: "boat",
};

// 分割模型能认、但物体识别漏掉时，用分割结果补一个物体
const DET_OF = {
  person: "person", sofa: "couch", chair: "chair", "dining table": "dining table", tv: "tv",
  bottle: "bottle", "potted plant": "potted plant", cat: "cat", dog: "dog", car: "car",
  bus: "bus", bicycle: "bicycle", motorbike: "motorcycle",
};

// 要下载的三个大文件。每个都有几个来源同时开始下，谁先下到一定量就用谁、停掉其他的：
// 国外一般是本站最快，国内 github.io 常常很慢，这时 npmmirror / jsDelivr 会胜出。
// 下完校验 SHA-256，镜像上的文件跟本站这份不一样就不用。
const NPMMIRROR = "https://registry.npmmirror.com/@mediapipe/tasks-vision/1.3.0/files/";
const JSDELIVR = ["https://cdn.jsdelivr.net", "https://gcore.jsdelivr.net"].map(
  (h) => h + "/gh/Hachi630/naiwa-photo@b73490a/" // 钉死在一个提交上，内容不会变
);
const FILES = [
  {
    path: "vendor/mediapipe/wasm/vision_wasm_internal.wasm",
    mirrors: [NPMMIRROR + "wasm/vision_wasm_internal.wasm"],
    size: 14936533,
    sha256: "c17c385bfc0000852dacf350f92c19a0e4bc353c2e17d96a866259bc9f68fe8e",
  },
  {
    path: "models/efficientdet_lite0.tflite",
    mirrors: JSDELIVR.map((h) => h + "models/efficientdet_lite0.tflite"),
    size: 4602795,
    sha256: "0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb",
  },
  {
    path: "models/deeplab_v3.tflite",
    mirrors: JSDELIVR.map((h) => h + "models/deeplab_v3.tflite"),
    size: 2780176,
    sha256: "ff36e24d40547fe9e645e2f4e8745d1876d6e38b332d39a82f0bf0f5d1d561b3",
  },
];
const TOTAL = FILES.reduce((s, f) => s + f.size, 0);
// 先下到这么多的来源胜出。太小只比得出谁响应快，比不出谁下得快
const raceBytes = (file) => Math.min(1 << 20, file.size * 0.15);

let loading = null;
const got = new Map(); // 每个文件目前下了多少字节
const listeners = new Set();
export let sceneReady = false;
export let sceneSources = {}; // 每个文件最后用的是哪个来源（调试用）

function progress() {
  let n = 0;
  for (const v of got.values()) n += v;
  return Math.min(1, n / TOTAL);
}

// 下载进度 0..1；返回取消监听的函数
export function onSceneProgress(cb) {
  listeners.add(cb);
  cb(progress());
  return () => listeners.delete(cb);
}

function setGot(file, n) {
  got.set(file.path, n);
  const p = progress();
  for (const cb of listeners) cb(p);
}

async function sha256(buf) {
  if (!crypto.subtle) return null; // 非 https 页面拿不到，就不校验
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

function join(chunks, len) {
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// 几个来源一起下，第一个下够 raceBytes（或下完）的胜出，其余中止
function race(file, urls) {
  return new Promise((resolve, reject) => {
    let winner = null;
    let failed = 0;
    const runs = urls.map((url) => ({ url, ctrl: new AbortController(), len: 0 }));
    const lose = (r, e) => {
      e.url = r.url;
      if (winner === r) return reject(e);
      if (winner) return;
      if (++failed === runs.length) { e.all = true; reject(e); }
    };
    for (const r of runs) {
      (async () => {
        const res = await fetch(r.url, { signal: r.ctrl.signal });
        if (!res.ok) throw new Error(`${res.status} ${r.url}`);
        const chunks = [];
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          r.len += value.length;
          if (!winner && r.len >= raceBytes(file)) win(r);
          if (winner === r) setGot(file, r.len);
          else setGot(file, Math.max(...runs.map((x) => x.len)));
        }
        if (!winner) win(r);
        if (winner === r) resolve({ url: r.url, buf: join(chunks, r.len) });
      })().catch((e) => lose(r, e));
    }
    function win(r) {
      winner = r;
      for (const x of runs) if (x !== r) x.ctrl.abort();
    }
  });
}

async function download(file) {
  let urls = [BASE + file.path, ...file.mirrors];
  while (urls.length) {
    let bad;
    try {
      const { url, buf } = await race(file, urls);
      bad = url;
      const h = await sha256(buf);
      if (h && h !== file.sha256) throw new Error("校验不对");
      sceneSources[file.path] = url;
      return buf;
    } catch (e) {
      console.warn("下载出错，换个来源", e.url || bad, e);
      if (e.all) break;
      // 胜出的那个中途断了或校验不对：去掉它，剩下的再比一次
      urls = urls.filter((u) => u !== (e.url || bad));
      setGot(file, 0);
    }
  }
  throw new Error("所有来源都下载失败: " + file.path);
}

export function loadScene() {
  if (!loading) {
    got.clear();
    loading = (async () => {
      const [wasm, det, seg] = await Promise.all(FILES.map(download));
      // wasm 用下载好的那份（blob 地址），不会再下载一遍
      const fs = {
        wasmLoaderPath: BASE + "vendor/mediapipe/wasm/vision_wasm_internal.js",
        wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: "application/wasm" })),
      };
      const [detector, segmenter] = await Promise.all([
        ObjectDetector.createFromOptions(fs, {
          baseOptions: { modelAssetBuffer: det, delegate: "CPU" },
          scoreThreshold: 0.3,
          maxResults: 15,
          runningMode: "IMAGE",
        }),
        ImageSegmenter.createFromOptions(fs, {
          baseOptions: { modelAssetBuffer: seg, delegate: "CPU" },
          outputCategoryMask: true,
          outputConfidenceMasks: false,
          runningMode: "IMAGE",
        }),
      ]);
      sceneReady = true;
      return { detector, segmenter, labels: segmenter.getLabels() };
    })();
    // 失败了允许下次重试
    loading.catch(() => { loading = null; });
  }
  return loading;
}

function iou(a, b) {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

// photo: 已经缩放好的照片 canvas。返回 { objects, mask }，坐标都是照片坐标。
export async function analyseScene(photo) {
  const models = await loadScene();
  const k = Math.min(1, INPUT_SIDE / Math.max(photo.width, photo.height));
  const c = document.createElement("canvas");
  c.width = Math.round(photo.width * k);
  c.height = Math.round(photo.height * k);
  c.getContext("2d").drawImage(photo, 0, 0, c.width, c.height);

  const det = models.detector.detect(c);
  const seg = models.segmenter.segment(c);
  const m = seg.categoryMask;
  const mask = { w: m.width, h: m.height, data: new Uint8Array(m.getAsUint8Array()), labels: models.labels, sx: photo.width / m.width, sy: photo.height / m.height };
  seg.close();

  const objects = [];
  for (const d of det.detections) {
    const cat = d.categories[0];
    const b = d.boundingBox;
    const label = cat.categoryName;
    objects.push({
      label,
      score: cat.score,
      x: b.originX / k, y: b.originY / k, w: b.width / k, h: b.height / k,
      seg: SEG_OF[label] ? mask.labels.indexOf(SEG_OF[label]) : -1,
    });
  }

  // 分割补漏：某类像素够多、又没有对应的识别框，就按这类像素的范围补一个
  const W = mask.w, H = mask.h, n = W * H;
  const stats = new Map();
  for (let i = 0; i < n; i++) {
    const v = mask.data[i];
    if (!v) continue;
    let s = stats.get(v);
    if (!s) stats.set(v, (s = { cnt: 0, x0: W, y0: H, x1: 0, y1: 0 }));
    const x = i % W, y = (i / W) | 0;
    s.cnt++;
    if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x;
    if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
  }
  for (const [cls, s] of stats) {
    const name = mask.labels[cls];
    const detLabel = DET_OF[name];
    if (!detLabel || s.cnt < n * 0.02) continue;
    const box = { x: s.x0 * mask.sx, y: s.y0 * mask.sy, w: (s.x1 - s.x0 + 1) * mask.sx, h: (s.y1 - s.y0 + 1) * mask.sy };
    if (objects.some((o) => o.seg === cls && iou(o, box) > 0.2)) continue;
    objects.push({ label: detLabel, score: 0.5, ...box, seg: cls, fromSeg: true });
  }

  return { objects, mask };
}
