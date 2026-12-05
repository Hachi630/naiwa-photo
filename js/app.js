import { loadSprites, Composer, nextPose, canChangePose } from "./compose.js";
import { pickCaption } from "./captions.js";

const $ = (s) => document.querySelector(s);
const els = {
  drop: $("#drop"),
  file: $("#file"),
  result: $("#result"),
  canvas: $("#out"),
  badge: $("#badge"),
  reroll: $("#reroll"),
  save: $("#save"),
  nextCaption: $("#nextCaption"),
  pose: $("#pose"),
  flip: $("#flip"),
  capOn: $("#capOn"),
  filterOn: $("#filterOn"),
  change: $("#change"),
  status: $("#status"),
};

let composer = null;
const ready = loadSprites("assets/naiwa").then((sprites) => {
  composer = new Composer(els.canvas, sprites);
});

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

function showBadge() {
  const { rare, st } = composer;
  let text = "";
  if (rare) text = `✨ 遇到了稀有的${rare.name}（${rare.pct}）`;
  else if (st.shot === "tiny") text = "🔍 奶蛙躲起来了，找找看";
  els.badge.textContent = text;
  els.badge.hidden = !text;
}

function newRoll() {
  composer.roll();
  composer.opts.caption = pickCaption(composer.st.shot, composer.an.dark, composer.opts.caption);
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
  try {
    const img = await new Promise((ok, fail) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => fail(new Error("decode"));
      im.src = url;
    });
    composer.setPhoto(img);
    els.drop.hidden = true;
    els.result.hidden = false;
    els.status.textContent = "";
    newRoll();
  } catch {
    els.status.textContent = "这张图打不开，换一张试试（iPhone 的 HEIC 可以先截个图）";
  } finally {
    URL.revokeObjectURL(url);
  }
}

els.file.addEventListener("change", () => {
  openFile(els.file.files[0]);
  els.file.value = "";
});

for (const t of [document.body]) {
  t.addEventListener("dragover", (e) => { e.preventDefault(); els.drop.classList.add("over"); });
  t.addEventListener("dragleave", () => els.drop.classList.remove("over"));
  t.addEventListener("drop", (e) => {
    e.preventDefault();
    els.drop.classList.remove("over");
    openFile(e.dataTransfer.files[0]);
  });
}
document.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (item) openFile(item.getAsFile());
});

// ---------- 按钮 ----------
els.reroll.addEventListener("click", newRoll);
els.nextCaption.addEventListener("click", () => {
  composer.opts.caption = pickCaption(composer.st.shot, composer.an.dark, composer.opts.caption);
  composer.opts.showCaption = els.capOn.checked = true;
  render();
});
els.pose.addEventListener("click", () => {
  if (nextPose(composer.st)) { composer.regrade(); render(); }
});
els.flip.addEventListener("click", () => {
  composer.st.flip = !composer.st.flip;
  composer.regrade();
  render();
});
els.capOn.addEventListener("change", () => { composer.opts.showCaption = els.capOn.checked; render(); });
els.filterOn.addEventListener("change", () => { composer.opts.filter = els.filterOn.checked; render(); });
els.change.addEventListener("click", () => els.file.click());

els.save.addEventListener("click", async () => {
  const blob = await new Promise((ok) => els.canvas.toBlob(ok, "image/jpeg", 0.92));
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

// ---------- 拖动 / 缩放奶蛙 ----------
const pointers = new Map();
let pinchStart = null;

function toImage(e) {
  const r = els.canvas.getBoundingClientRect();
  const k = els.canvas.width / r.width;
  return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
}

function scaleBy(f) {
  const st = composer.st;
  const foot = st.cy + st.h / 2;
  const nh = Math.min(Math.max(st.h * f, composer.an.H * 0.04), composer.an.H * 4);
  st.cy = foot - nh / 2; // 缩放时脚的位置不动
  st.h = nh;
}

els.canvas.addEventListener("pointerdown", (e) => {
  els.canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, toImage(e));
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchStart = { d: Math.hypot(a.x - b.x, a.y - b.y), h: composer.st.h };
  }
});

els.canvas.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = toImage(e);
  const prev = pointers.get(e.pointerId);
  pointers.set(e.pointerId, p);
  if (pointers.size === 1) {
    composer.st.cx += p.x - prev.x;
    composer.st.cy += p.y - prev.y;
  } else if (pointers.size === 2 && pinchStart) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    scaleBy((pinchStart.h * d) / pinchStart.d / composer.st.h);
  }
  render();
});

function endPointer(e) {
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 0) { composer.regrade(); render(); }
}
els.canvas.addEventListener("pointerup", endPointer);
els.canvas.addEventListener("pointercancel", endPointer);

let wheelTimer = 0;
els.canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  scaleBy(Math.exp(-e.deltaY * 0.0015));
  render();
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => { composer.regrade(); render(); }, 200);
}, { passive: false });

// 调试和测试用
window.naiwa = { openFile, get composer() { return composer; }, ready };
