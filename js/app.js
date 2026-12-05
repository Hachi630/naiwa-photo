import { loadSprites, Composer, nextPose, canChangePose, rollRare } from "./compose.js";
import { pickCaption } from "./captions.js";
import { loadScene, analyseScene, onSceneProgress, sceneReady } from "./scene.js";
import {
  buildCandidates, shuffleWeighted, occludersFor, perspectiveResize, canPerspective, resetHorizon, placeAt, visibility,
} from "./place.js";

const $ = (s) => document.querySelector(s);
const els = {
  drop: $("#drop"),
  file: $("#file"),
  result: $("#result"),
  canvas: $("#out"),
  badge: $("#badge"),
  hint: $("#hint"),
  reroll: $("#reroll"),
  save: $("#save"),
  nextCaption: $("#nextCaption"),
  pose: $("#pose"),
  flip: $("#flip"),
  paint: $("#paint"),
  clearPaint: $("#clearPaint"),
  capOn: $("#capOn"),
  filterOn: $("#filterOn"),
  change: $("#change"),
  status: $("#status"),
};

let composer = null;
let sprites = null;
const ready = loadSprites("assets/naiwa").then((s) => {
  sprites = s;
  composer = new Composer(els.canvas, s);
});

// 页面空下来就先把识别模型加载好，用户选完照片时多半已经好了
const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
idle(() => loadScene().catch(() => {}));

let candidates = [];
let queue = [];
let photoToken = 0; // 每换一张照片 +1，用来丢掉旧照片迟到的识别结果
const SCENE_WAIT_MS = 6000; // 模型还没下载好时，最多等几秒就先出图
let mode = "move"; // move：拖动 / 点一下放置；paint：涂遮挡

// ---------- 渲染（合并到下一帧）----------
let pending = false;
function render() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    composer.render();
  });
}

function updateOcc() {
  composer.st.occ = occludersFor(composer.scene, composer.st, sprites);
}

function showBadge() {
  const { rare, st } = composer;
  let text = "";
  if (rare) text = `✨ 遇到了稀有的${rare.name}（${rare.pct}）`;
  else if (st.shot === "tiny") text = "🔍 奶蛙躲起来了，找找看";
  els.badge.textContent = text;
  els.badge.hidden = !text;
}

function newCaption() {
  const { st, an, opts } = composer;
  opts.caption = pickCaption(st.shot === "object" ? "stand" : st.shot, an.dark, opts.caption, st.anchor);
}

function newRoll() {
  // 头被挡住、或者整个跑到画面外的摆法跳过，最多试 8 次
  let st = null;
  for (let tries = 0; tries < 8; tries++) {
    if (!queue.length) queue = shuffleWeighted(candidates);
    const cand = queue.shift().make();
    const occ = occludersFor(composer.scene, cand, sprites);
    const vis = visibility(composer.scene, cand, sprites, occ);
    st = cand;
    const bigEnough = cand.shot === "tiny" || cand.h > composer.an.H * 0.14;
    if (vis.head > 0.75 && vis.body > 0.25 && bigEnough) break;
  }
  composer.st = st;
  composer.rare = rollRare();
  if (Math.random() < 0.25 && composer.st.shot !== "peek" && composer.st.shot !== "passby" && composer.st.shot !== "object") composer.st.flip = true;
  composer.regrade();
  updateOcc();
  newCaption();
  els.pose.disabled = !canChangePose(composer.st);
  showBadge();
  render();
}

// ---------- 读照片 ----------
async function openFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    els.status.textContent = "这个好像不是图片，换一张试试";
    return;
  }
  els.status.textContent = "奶蛙正在赶来……";
  await ready;
  const url = URL.createObjectURL(file);
  let img;
  try {
    img = await new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => fail(new Error("decode"));
      im.src = url;
    });
  } catch {
    els.status.textContent = "这张图打不开，换一张试试（iPhone 的 HEIC 可以先截个图）";
    URL.revokeObjectURL(url);
    return;
  }
  URL.revokeObjectURL(url);
  composer.setPhoto(img);
  setMode("move");

  // 识别模型第一次要下载约 7MB。网络慢（比如在国内访问 github.io）时不能一直等：
  // 最多等几秒，没好就先随机放一只，模型好了再让"再来一张"变聪明
  const token = ++photoToken;
  const scenePromise = analyseScene(composer.photo).catch((e) => {
    console.warn("识别失败，改用随机摆放", e);
    return null;
  });
  let stopProgress = () => {};
  if (!sceneReady) {
    stopProgress = onSceneProgress((p) => {
      if (token !== photoToken) return;
      els.status.textContent = `奶蛙正在下载识别模型 ${Math.round(p * 100)}%（只有第一次需要）`;
    });
  } else {
    els.status.textContent = "奶蛙正在看你的照片……";
  }
  const TIMEOUT = {};
  const first = await Promise.race([
    scenePromise,
    new Promise((r) => setTimeout(() => r(TIMEOUT), sceneReady ? 15000 : SCENE_WAIT_MS)),
  ]);
  if (token !== photoToken) return; // 期间又换了照片
  useScene(first === TIMEOUT ? null : first);
  els.drop.hidden = true;
  els.result.hidden = false;
  newRoll();

  if (first !== TIMEOUT) {
    stopProgress();
    els.status.textContent = first ? "" : "照片识别没成功，先用随机摆放（可以点一下照片挪奶蛙）";
    return;
  }
  scenePromise.then((scene) => {
    stopProgress();
    if (token !== photoToken) return;
    if (!scene) {
      els.status.textContent = "识别模型下载失败，先用随机摆放。网络好一点时换张照片会再试";
      return;
    }
    useScene(scene);
    updateOcc();
    render();
    els.status.textContent = "✓ 奶蛙看懂这张照片了，点「再来一张」试试";
  });
}

function useScene(scene) {
  composer.setScene(scene);
  candidates = buildCandidates(scene, composer.an, sprites);
  queue = [];
}

els.file.addEventListener("change", () => {
  openFile(els.file.files[0]);
  els.file.value = "";
});

document.body.addEventListener("dragover", (e) => { e.preventDefault(); els.drop.classList.add("over"); });
document.body.addEventListener("dragleave", () => els.drop.classList.remove("over"));
document.body.addEventListener("drop", (e) => {
  e.preventDefault();
  els.drop.classList.remove("over");
  openFile(e.dataTransfer.files[0]);
});
document.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (item) openFile(item.getAsFile());
});

// ---------- 按钮 ----------
els.reroll.addEventListener("click", () => {
  if (els.status.textContent.startsWith("✓")) els.status.textContent = "";
  newRoll();
});
els.nextCaption.addEventListener("click", () => {
  newCaption();
  composer.opts.showCaption = els.capOn.checked = true;
  render();
});
els.pose.addEventListener("click", () => {
  if (nextPose(composer.st)) { composer.regrade(); updateOcc(); render(); }
});
els.flip.addEventListener("click", () => {
  composer.st.flip = !composer.st.flip;
  composer.regrade();
  render();
});
els.capOn.addEventListener("change", () => { composer.opts.showCaption = els.capOn.checked; render(); });
els.filterOn.addEventListener("change", () => { composer.opts.filter = els.filterOn.checked; render(); });
els.change.addEventListener("click", () => els.file.click());

function setMode(m) {
  mode = m;
  els.paint.classList.toggle("on", m === "paint");
  els.paint.textContent = m === "paint" ? "✓ 涂好了" : "🖌 涂遮挡";
  els.hint.textContent = m === "paint"
    ? "在要挡住奶蛙的东西上涂一涂（比如桌子边、被子）"
    : "点一下照片，奶蛙就站过去 · 拖动挪位置 · 双指或滚轮缩放";
  if (composer) { composer.opts.paintPreview = m === "paint"; render(); }
}
els.paint.addEventListener("click", () => setMode(mode === "paint" ? "move" : "paint"));
els.clearPaint.addEventListener("click", () => { composer.clearUserMask(); render(); });

els.save.addEventListener("click", async () => {
  const preview = composer.opts.paintPreview;
  composer.opts.paintPreview = false;
  composer.renderFinal(); // 保存的图按原尺寸精细重算
  const blob = await new Promise((ok) => els.canvas.toBlob(ok, "image/jpeg", 0.92));
  composer.opts.paintPreview = preview;
  render();
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const name = `naiwa-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;
  const file = new File([blob], name, { type: "image/jpeg" });
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

// ---------- 拖动 / 点一下 / 缩放 / 涂抹 ----------
const pointers = new Map();
let pinchStart = null;
let gesture = null; // 这次按下的起点，用来区分"点一下"和"拖动"

function toImage(e) {
  const r = els.canvas.getBoundingClientRect();
  // 画布是 object-fit: contain，长图会有黑边，要按真正显示图片的那块区域来换算
  const cw = els.canvas.width, ch = els.canvas.height;
  const s = Math.min(r.width / cw, r.height / ch);
  const ox = (r.width - cw * s) / 2, oy = (r.height - ch * s) / 2;
  const k = 1 / s;
  return { x: (e.clientX - r.left - ox) * k, y: (e.clientY - r.top - oy) * k, k };
}

function scaleBy(f) {
  const st = composer.st;
  const foot = st.cy + st.h / 2;
  const nh = Math.min(Math.max(st.h * f, composer.an.H * 0.03), composer.an.H * 4);
  st.cy = foot - nh / 2; // 缩放时脚的位置不动
  st.h = nh;
  resetHorizon(st);
  updateOcc();
}

function brushTo(p, from) {
  const mask = composer.ensureUserMask();
  const c = mask.getContext("2d");
  const r = Math.min(composer.an.W, composer.an.H) * 0.035;
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  c.lineWidth = r * 2;
  c.strokeStyle = "#000";
  c.shadowColor = "#000";
  c.shadowBlur = r * 0.5;
  c.beginPath();
  c.moveTo(from.x, from.y);
  c.lineTo(p.x + 0.01, p.y);
  c.stroke();
  c.restore();
  composer.updateUserCut();
  render();
}

els.canvas.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  els.canvas.setPointerCapture(e.pointerId);
  const p = toImage(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 1) {
    gesture = { x: p.x, y: p.y, k: p.k, t: performance.now(), moved: false };
    if (mode === "move") composer.interacting = true;
  }
  if (pointers.size === 2) {
    if (gesture) gesture.moved = true; // 两个手指就不是"点一下"了
    const [a, b] = [...pointers.values()];
    pinchStart = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), h: composer.st.h };
    composer.interacting = true;
  }
  if (mode === "paint" && pointers.size === 1) brushTo(p, p);
});

function moveBy(dx, dy) {
  const st = composer.st;
  st.cx += dx;
  st.cy += dy;
  if (canPerspective(st)) perspectiveResize(st, composer.an); // 往下拖变大，往上拖变小
  st.behind = [];
  updateOcc();
}

els.canvas.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = toImage(e);
  const prev = pointers.get(e.pointerId);
  pointers.set(e.pointerId, p);
  if (pointers.size === 2 && pinchStart) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    scaleBy((pinchStart.h * d) / pinchStart.d / composer.st.h);
    render();
    return;
  }
  if (pointers.size !== 1) return;
  if (mode === "paint") { brushTo(p, prev); return; }
  if (!gesture) return;
  if (!gesture.moved) {
    // 手指动了 4 个屏幕像素以上才算拖动（不然算"点一下"）；一旦算拖动，从按下的位置开始跟手
    if (Math.hypot(p.x - gesture.x, p.y - gesture.y) < 4 * gesture.k) return;
    gesture.moved = true;
    moveBy(p.x - gesture.x, p.y - gesture.y);
  } else {
    moveBy(p.x - prev.x, p.y - prev.y);
  }
  render();
});

function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  const p = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 1) {
    // 缩放完抬起一个手指，剩下那个手指接着拖
    const [q] = [...pointers.values()];
    gesture = { x: q.x, y: q.y, k: q.k, t: 0, moved: true };
    return;
  }
  if (pointers.size > 0) return;
  if (mode === "move" && gesture && !gesture.moved && performance.now() - gesture.t < 500 && e.type === "pointerup") {
    placeAt(composer.st, composer.an, sprites, p.x, p.y);
    els.pose.disabled = !canChangePose(composer.st);
    updateOcc();
  }
  gesture = null;
  composer.interacting = false;
  composer.regrade();
  render();
}
els.canvas.addEventListener("pointerup", endPointer);
els.canvas.addEventListener("pointercancel", endPointer);

let wheelTimer = 0;
els.canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  composer.interacting = true;
  scaleBy(Math.exp(-e.deltaY * 0.0015));
  render();
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => { composer.interacting = false; composer.regrade(); render(); }, 200);
}, { passive: false });

setMode("move");

// 调试和测试用
window.naiwa = { openFile, get composer() { return composer; }, get candidates() { return candidates; }, ready, newRoll };
