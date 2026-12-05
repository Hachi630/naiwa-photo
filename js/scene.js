// 看懂照片：物体识别（EfficientDet-Lite0）+ 语义分割（DeepLab v3）
// 两个模型和运行库都放在本站，在用户浏览器里跑，不调用外部服务。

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

// 要下载的三个大文件（size 是解压后的字节数，用来算进度）
const FILES = [
  { url: BASE + "vendor/mediapipe/wasm/vision_wasm_internal.wasm", size: 14936533 },
  { url: BASE + "models/efficientdet_lite0.tflite", size: 4602795 },
  { url: BASE + "models/deeplab_v3.tflite", size: 2780176 },
];
const TOTAL = FILES.reduce((s, f) => s + f.size, 0);

let loading = null;
let received = 0;
const listeners = new Set();
export let sceneReady = false;

// 下载进度 0..1；返回取消监听的函数
export function onSceneProgress(cb) {
  listeners.add(cb);
  cb(Math.min(1, received / TOTAL));
  return () => listeners.delete(cb);
}

function report(n) {
  received += n;
  const p = Math.min(1, received / TOTAL);
  for (const cb of listeners) cb(p);
}

// 自己下载（能显示进度），而不是让 MediaPipe 自己去拿
async function download(file) {
  const res = await fetch(file.url);
  if (!res.ok) throw new Error(`下载失败 ${res.status}: ${file.url}`);
  if (!res.body || !res.body.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    report(buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let len = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    len += value.length;
    report(value.length);
  }
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export function loadScene() {
  if (!loading) {
    received = 0;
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
