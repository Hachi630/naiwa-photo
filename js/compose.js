// 奶蛙合成核心：分析照片 → 决定奶蛙怎么出镜 → 按照片的光线给奶蛙调色 → 合成
// 全部在浏览器里完成，不调用任何外部服务。

const MAX_SIDE = 1600; // 输出图最长边
const PREVIEW_BUDGET = 400000; // 预览时奶蛙图层最多算多少像素

export const SPRITE_NAMES = ["front", "look", "look_right", "side", "side_right", "back", "cross_arms"];

// 每种出镜方式的权重
const SHOTS = [
  { id: "stand", w: 32 },
  { id: "peek", w: 18 },
  { id: "closeup", w: 14 },
  { id: "passby", w: 14 },
  { id: "back", w: 14 },
  { id: "tiny", w: 8 },
];

// 稀有奶蛙
export const RARES = [
  { id: "pink", name: "粉红奶蛙", pct: "2%", p: 0.02, hue: 335, satMul: 0.75 },
  { id: "blue", name: "蓝莓奶蛙", pct: "1.5%", p: 0.015, hue: 212, satMul: 0.85 },
  { id: "ghost", name: "幽灵奶蛙", pct: "1.5%", p: 0.015, ghost: true },
];

// 换姿势时，每种出镜方式能用的图
const POSES = {
  stand: ["front", "look", "look_right", "cross_arms", "side", "side_right", "back"],
  back: ["back", "front", "look", "look_right", "cross_arms", "side", "side_right"],
  tiny: ["front", "look", "look_right", "back", "side", "side_right", "cross_arms"],
  peekL: ["look_right", "side_right"],
  peekR: ["look", "side"],
  passbyL: ["side_right", "look_right"],
  passbyR: ["side", "look"],
  closeup: ["front"],
  object: ["front", "look", "look_right", "cross_arms", "side", "side_right", "back"],
};

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const DEG = Math.PI / 180;

function weighted(list) {
  const total = list.reduce((s, x) => s + x.w, 0);
  let r = Math.random() * total;
  for (const x of list) if ((r -= x.w) < 0) return x;
  return list[list.length - 1];
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function loadImage(src) {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error("图片加载失败: " + src));
    img.src = src;
  });
}

export async function loadSprites(base) {
  const out = {};
  await Promise.all(
    SPRITE_NAMES.map(async (name) => {
      const img = await loadImage(`${base}/${name}.png`);
      const c = makeCanvas(img.naturalWidth, img.naturalHeight);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      out[name] = { name, w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height) };
    })
  );
  return out;
}

// ---------- 照片分析 ----------

function lumOf(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function analyse(photo) {
  const W = photo.width, H = photo.height;

  // 粗网格：亮度、颜色
  const gw = 64, gh = Math.max(1, Math.round((64 * H) / W));
  const sc = makeCanvas(gw, gh);
  const sctx = sc.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(photo, 0, 0, gw, gh);
  const sd = sctx.getImageData(0, 0, gw, gh).data;
  const n = gw * gh;
  const lum = new Float32Array(n), R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
  let sr = 0, sg = 0, sb = 0, sl = 0, ss = 0;
  for (let i = 0; i < n; i++) {
    const r = sd[i * 4] / 255, g = sd[i * 4 + 1] / 255, b = sd[i * 4 + 2] / 255;
    R[i] = r; G[i] = g; B[i] = b;
    const l = lumOf(r, g, b);
    lum[i] = l;
    sr += r; sg += g; sb += b; sl += l;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    ss += mx > 0 ? (mx - mn) / mx : 0;
  }
  const meanL = sl / n;
  let varL = 0;
  for (let i = 0; i < n; i++) varL += (lum[i] - meanL) ** 2;
  const sorted = Array.from(lum).sort((a, b) => a - b);
  const p2 = sorted[Math.floor(n * 0.02)];

  // 光从哪边来：比较左右两侧（上面 70%）的亮度
  let lL = 0, lR = 0, cL = 0, cR = 0;
  for (let y = 0; y < Math.round(gh * 0.7); y++) {
    for (let x = 0; x < gw; x++) {
      if (x < gw / 3) { lL += lum[y * gw + x]; cL++; }
      else if (x >= (gw * 2) / 3) { lR += lum[y * gw + x]; cR++; }
    }
  }
  lL /= cL || 1; lR /= cR || 1;
  const dir = clamp(((lR - lL) / Math.max(0.12, meanL)) * 1.2, -1, 1);

  // 噪点和清晰度（在 ≤800 宽的图上算）
  const nw = Math.min(800, W), nh = Math.max(3, Math.round((H * nw) / W));
  const nc = makeCanvas(nw, nh);
  const nctx = nc.getContext("2d", { willReadFrequently: true });
  nctx.drawImage(photo, 0, 0, nw, nh);
  const nd = nctx.getImageData(0, 0, nw, nh).data;
  const grey = new Float32Array(nw * nh);
  for (let i = 0; i < nw * nh; i++) grey[i] = lumOf(nd[i * 4], nd[i * 4 + 1], nd[i * 4 + 2]);
  let noiseSum = 0, lapSum = 0, lapSq = 0, cnt = 0;
  for (let y = 1; y < nh - 1; y++) {
    for (let x = 1; x < nw - 1; x++) {
      const i = y * nw + x;
      const c = grey[i];
      const up = grey[i - nw], dn = grey[i + nw], lf = grey[i - 1], rt = grey[i + 1];
      // Immerkær 噪声估计
      const m = grey[i - nw - 1] + grey[i - nw + 1] + grey[i + nw - 1] + grey[i + nw + 1]
        - 2 * (up + dn + lf + rt) + 4 * c;
      noiseSum += Math.abs(m);
      const lap = up + dn + lf + rt - 4 * c;
      lapSum += lap; lapSq += lap * lap; cnt++;
    }
  }
  const noise = (Math.sqrt(Math.PI / 2) / 6) * (noiseSum / cnt); // 0..255
  const lapVar = lapSq / cnt - (lapSum / cnt) ** 2;

  return {
    W, H,
    grid: { gw, gh, lum, R, G, B },
    rgb: [sr / n, sg / n, sb / n],
    lum: meanL,
    std: Math.sqrt(varL / n),
    p2,
    sat: ss / n,
    dir,
    noise: clamp(noise, 0.8, 14),
    lapVar,
    dark: meanL < 0.27,
  };
}

function region(an, x0, y0, x1, y1) {
  const { gw, gh, lum, R, G, B } = an.grid;
  const gx0 = clamp(Math.floor((x0 / an.W) * gw), 0, gw - 1), gx1 = clamp(Math.ceil((x1 / an.W) * gw), gx0 + 1, gw);
  const gy0 = clamp(Math.floor((y0 / an.H) * gh), 0, gh - 1), gy1 = clamp(Math.ceil((y1 / an.H) * gh), gy0 + 1, gh);
  let l = 0, r = 0, g = 0, b = 0, c = 0;
  for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) {
    const i = y * gw + x;
    l += lum[i]; r += R[i]; g += G[i]; b += B[i]; c++;
  }
  return { lum: l / c, rgb: [r / c, g / c, b / c] };
}

// ---------- 出镜方式 ----------

export function rollRare() {
  let r = Math.random();
  for (const x of RARES) if ((r -= x.p) < 0) return x;
  return null;
}

export function rollShot(an, sprites, forceShot) {
  const W = an.W, H = an.H, m = Math.min(W, H);
  const shot = forceShot || weighted(SHOTS).id;
  const asp = (name) => sprites[name].w / sprites[name].h;
  // 照片本身越糊，奶蛙也跟着糊一点
  const softness = clamp(1 - (Math.log10(Math.max(an.lapVar, 1)) - 1.2) / 1.6, 0, 1);
  const baseBlur = m * (0.0006 + 0.0035 * softness);
  const st = { shot, sprite: "front", cx: W / 2, cy: H / 2, h: H / 2, rot: 0, flip: false, blur: baseBlur, motion: 0, shadow: true, side: null };

  if (shot === "stand" || shot === "back" || shot === "tiny") {
    st.sprite = shot === "back" ? "back" : pick(shot === "tiny" ? POSES.tiny : ["front", "front", "look", "look_right", "cross_arms", "side", "side_right"]);
    const a = asp(st.sprite);
    st.h = H * (shot === "tiny" ? rand(0.07, 0.11) : shot === "back" ? rand(0.3, 0.48) : rand(0.38, 0.6));
    if (st.h * a > W * 0.55) st.h = (W * 0.55) / a;
    const w = st.h * a;
    const cx = shot === "tiny" ? W * rand(0.12, 0.88) : shot === "back" ? W * rand(0.3, 0.7) : W * pick([0.24, 0.5, 0.76]) + W * rand(-0.06, 0.06);
    st.cx = clamp(cx, w / 2, W - w / 2);
    const foot = H * (shot === "tiny" ? rand(0.55, 0.95) : rand(0.86, 0.97));
    st.cy = foot - st.h / 2;
    if (shot === "tiny") st.blur = baseBlur * 0.6;
  } else if (shot === "peek" || shot === "passby") {
    const fromRight = Math.random() < 0.5;
    st.side = fromRight ? "R" : "L";
    st.sprite = POSES[shot + st.side][0];
    const a = asp(st.sprite);
    st.shadow = false;
    if (shot === "peek") {
      st.h = H * rand(0.62, 0.92);
      const vis = rand(0.42, 0.58);
      const w = st.h * a;
      st.cx = fromRight ? W + w * (0.5 - vis) : -w * (0.5 - vis);
      st.cy = H * rand(1.0, 1.1) - st.h / 2;
      st.rot = (fromRight ? -1 : 1) * rand(2, 8);
    } else {
      st.h = H * rand(0.85, 1.15);
      const vis = rand(0.65, 0.9);
      const w = st.h * a;
      st.cx = fromRight ? W + w * (0.5 - vis) : -w * (0.5 - vis);
      st.cy = H * rand(0.45, 0.72);
      st.rot = rand(-8, 8);
      st.motion = W * rand(0.025, 0.06);
      st.blur = baseBlur + m * 0.002;
    }
  } else if (shot === "closeup") {
    st.sprite = "front";
    st.shadow = false;
    const a = asp("front");
    const headW = Math.min(m * rand(0.55, 0.85), W * 0.8);
    const spriteW = headW / 0.44;
    st.h = spriteW / a;
    // 脸（两眼之间）放在画面里，绕着脸转，脸才不会转出画面
    const hx = W * rand(0.3, 0.7), hy = H * rand(0.25, 0.5);
    st.rot = rand(-18, 18);
    const d = 0.39 * st.h; // 脸到身体中心的距离
    st.cx = hx - d * Math.sin(st.rot * DEG);
    st.cy = hy + d * Math.cos(st.rot * DEG);
    st.blur = m * rand(0.006, 0.016);
  }
  return st;
}

export function nextPose(st) {
  const key = st.shot === "peek" || st.shot === "passby" ? st.shot + st.side : st.shot;
  const list = POSES[key];
  if (!list || list.length < 2) return false;
  const foot = st.cy + st.h / 2;
  st.sprite = list[(list.indexOf(st.sprite) + 1) % list.length];
  st.cy = foot - st.h / 2;
  return true;
}

export function canChangePose(st) {
  const key = st.shot === "peek" || st.shot === "passby" ? st.shot + st.side : st.shot;
  return (POSES[key] || []).length > 1;
}

// ---------- 调色 ----------

export function gradeParams(an, st, spr, rare) {
  const w = st.h * (spr.w / spr.h);
  const loc = region(an, st.cx - w, st.cy - st.h * 0.75, st.cx + w, st.cy + st.h * 0.75);
  const target = 0.55 * loc.lum + 0.45 * an.lum;
  // 暗处的奶蛙要真的暗下去（变成土黄色），不然会像在发光
  let gain = clamp(target / 0.55, 0.26, 1.12);
  if (target > 0.3) gain = Math.pow(gain, 0.85);
  if (st.shot === "closeup") gain *= 0.88;
  const avg = [0, 1, 2].map((k) => 0.5 * loc.rgb[k] + 0.5 * an.rgb[k]);
  const mAvg = Math.max(1e-3, (avg[0] + avg[1] + avg[2]) / 3);
  let tint = avg.map((c) => clamp(1 + (c / mAvg - 1) * 0.6, 0.65, 1.35));
  // 照片颜色越淡，奶蛙也跟着淡一点
  let sat = (0.72 + 0.28 * clamp(target / 0.4, 0, 1)) * clamp(0.58 + an.sat * 1.2, 0.62, 1.0);
  const con = clamp(0.8 + (an.std - 0.18) * 1.4, 0.72, 1.08);
  const lift = avg.map((c) => (c / mAvg) * an.p2 * 0.5);
  const dir = (st.flip ? -an.dir : an.dir) * 0.3;
  if (rare && rare.ghost) {
    sat *= 0.25;
    tint = [tint[0] * 0.85, tint[1] * 0.95, tint[2] * 1.15];
    gain *= 1.15;
  }
  const q = (v) => Math.round(v * 100) / 100;
  return {
    gain: q(gain), tint: tint.map(q), sat: q(sat), con: q(con), lift: lift.map((v) => Math.round(v * 1000) / 1000), dir: q(dir),
    hue: rare && rare.hue != null ? rare.hue : null, hueSat: rare && rare.satMul ? rare.satMul : 1,
  };
}

function rgb2hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx > 0 ? d / mx : 0, mx];
}

function hsv2rgb(h, s, v) {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r, g, b;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

const gradeCache = new Map();

export function gradeSprite(spr, p) {
  const key = spr.name + JSON.stringify(p);
  if (gradeCache.has(key)) return gradeCache.get(key);
  const { w, h } = spr;
  const src = spr.data.data;
  const out = new ImageData(w, h);
  const d = out.data;
  const [tr, tg, tb] = p.tint.map((t) => t * p.gain);
  const [lr, lg, lb] = p.lift;
  for (let y = 0; y < h; y++) {
    const vy = 1 + 0.06 * (1 - (2 * y) / h); // 上面稍亮
    const ao = y / h > 0.85 ? 1 - 0.12 * ((y / h - 0.85) / 0.15) : 1; // 脚边稍暗
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = src[i + 3];
      if (!a) continue;
      let r = src[i] / 255, g = src[i + 1] / 255, b = src[i + 2] / 255;
      if (p.hue != null) {
        const [hh, ss, vv] = rgb2hsv(r, g, b);
        // 只改黄色的皮肤：肚皮（低饱和）、手脚（暗）、眼睛（绿）都不动
        if (hh > 28 && hh < 72 && ss > 0.35 && vv > 0.5) {
          const wgt = clamp((ss - 0.35) / 0.15, 0, 1) * clamp((vv - 0.5) / 0.1, 0, 1);
          const [nr, ng, nb] = hsv2rgb(p.hue, ss * p.hueSat, vv * 0.97);
          r += (nr - r) * wgt; g += (ng - g) * wgt; b += (nb - b) * wgt;
        }
      }
      const l = lumOf(r, g, b);
      r = l + (r - l) * p.sat; g = l + (g - l) * p.sat; b = l + (b - l) * p.sat;
      r = (r - 0.5) * p.con + 0.5; g = (g - 0.5) * p.con + 0.5; b = (b - 0.5) * p.con + 0.5;
      const shade = (1 + p.dir * ((2 * x) / w - 1)) * vy * ao;
      d[i] = (r * tr * shade + lr) * 255;
      d[i + 1] = (g * tg * shade + lg) * 255;
      d[i + 2] = (b * tb * shade + lb) * 255;
      d[i + 3] = a;
    }
  }
  const c = makeCanvas(w, h);
  c.getContext("2d").putImageData(out, 0, 0);
  if (gradeCache.size > 24) gradeCache.delete(gradeCache.keys().next().value);
  gradeCache.set(key, c);
  return c;
}

// ---------- 模糊（预乘 alpha 的盒式模糊，Safari 也能用）----------

function boxH(src, dst, w, h, r) {
  const div = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let x = -r; x <= r; x++) if (x >= 0 && x < w) sum += src[row + x * 4 + c];
      for (let x = 0; x < w; x++) {
        dst[row + x * 4 + c] = sum * div;
        const add = x + r + 1, rem = x - r;
        if (add < w) sum += src[row + add * 4 + c];
        if (rem >= 0) sum -= src[row + rem * 4 + c];
      }
    }
  }
}

function boxV(src, dst, w, h, r) {
  const div = 1 / (2 * r + 1);
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      const col = x * 4 + c;
      let sum = 0;
      for (let y = -r; y <= r; y++) if (y >= 0 && y < h) sum += src[y * w * 4 + col];
      for (let y = 0; y < h; y++) {
        dst[y * w * 4 + col] = sum * div;
        const add = y + r + 1, rem = y - r;
        if (add < h) sum += src[add * w * 4 + col];
        if (rem >= 0) sum -= src[rem * w * 4 + col];
      }
    }
  }
}

// 单通道版本（只模糊 alpha，用来算边缘）
function box1H(src, dst, w, h, r) {
  const div = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = -r; x <= r; x++) if (x >= 0 && x < w) sum += src[row + x];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum * div;
      const add = x + r + 1, rem = x - r;
      if (add < w) sum += src[row + add];
      if (rem >= 0) sum -= src[row + rem];
    }
  }
}

function box1V(src, dst, w, h, r) {
  const div = 1 / (2 * r + 1);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) if (y >= 0 && y < h) sum += src[y * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * div;
      const add = y + r + 1, rem = y - r;
      if (add < h) sum += src[add * w + x];
      if (rem >= 0) sum -= src[rem * w + x];
    }
  }
}

// bg：奶蛙身后那块照片的缩略图 {data, w, h}（缩小本身就等于模糊），wrapR：光晕宽度。
// 边缘会染上一点背景的颜色（light wrap），让奶蛙不像剪贴上去的。
const NOISE = new Float32Array(65536).map(() => (Math.random() + Math.random() + Math.random() - 1.5) * 1.4);

// 复用的大数组，避免每次重算都重新分配几十 MB
let bufA = new Float32Array(0), bufB = new Float32Array(0), bufC = new Float32Array(0), bufD = new Float32Array(0);
function buf(cur, n) { return cur.length >= n ? cur : new Float32Array(n); }

function blurAndGrain(img, sigma, motion, grain, bg, wrapR) {
  const noiseOff = (Math.random() * 65536) | 0;
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const r = Math.round(sigma), mr = Math.round(motion / 2);
  const blurred = r >= 1 || mr >= 1;
  let a = null;
  if (blurred) {
    // 预乘 alpha 再模糊，边缘才不会发黑
    bufA = buf(bufA, n * 4); bufB = buf(bufB, n * 4);
    a = bufA; let b = bufB;
    for (let i = 0; i < n * 4; i += 4) {
      const al = d[i + 3] / 255;
      a[i] = d[i] * al; a[i + 1] = d[i + 1] * al; a[i + 2] = d[i + 2] * al; a[i + 3] = d[i + 3];
    }
    if (r >= 1) for (let p = 0; p < 3; p++) { boxH(a, b, w, h, r); boxV(b, a, w, h, r); }
    if (mr >= 1) { boxH(a, b, w, h, mr); [a, b] = [b, a]; }
  }
  // 边缘程度：alpha 再模糊一次，越靠近边缘越小
  let inner = null;
  const wr = Math.round(wrapR || 0);
  if (bg && wr >= 1) {
    bufC = buf(bufC, n); bufD = buf(bufD, n);
    const al = bufC, tmp = bufD;
    if (blurred) for (let i = 0; i < n; i++) al[i] = a[i * 4 + 3] / 255;
    else for (let i = 0; i < n; i++) al[i] = d[i * 4 + 3] / 255;
    for (let p = 0; p < 2; p++) { box1H(al, tmp, w, h, wr); box1V(tmp, al, w, h, wr); }
    inner = al;
  }
  const sx = bg ? bg.w / w : 0, sy = bg ? bg.h / h : 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const al = blurred ? a[i + 3] : d[i + 3];
      if (al < 0.5) { d[i + 3] = 0; continue; }
      let R, G, B;
      if (blurred) { const k = 255 / al; R = a[i] * k; G = a[i + 1] * k; B = a[i + 2] * k; }
      else { R = d[i]; G = d[i + 1]; B = d[i + 2]; }
      if (inner) {
        const e = (1 - inner[i >> 2]) * 0.75; // 0 在里面，越到边越大
        if (e > 0.01) {
          // 只有边缘的像素才去取背景色
          const j = (Math.min(bg.h - 1, (y * sy) | 0) * bg.w + Math.min(bg.w - 1, (x * sx) | 0)) * 4;
          R += (bg.data[j] - R) * e; G += (bg.data[j + 1] - G) * e; B += (bg.data[j + 2] - B) * e;
        }
      }
      // 单色噪点，模拟手机传感器（查表，比每个像素调三次 Math.random 快）
      const nz = grain ? NOISE[((i >> 2) + noiseOff) & 65535] * grain : 0;
      d[i] = R + nz; d[i + 1] = G + nz; d[i + 2] = B + nz; d[i + 3] = al;
    }
  }
}

// ---------- 滤镜和文字 ----------

let grainTile = null;
function getGrainPattern(ctx) {
  if (!grainTile) {
    grainTile = makeCanvas(384, 384);
    const g = grainTile.getContext("2d");
    const im = g.createImageData(384, 384);
    for (let i = 0; i < im.data.length; i += 4) {
      const v = 128 + (Math.random() + Math.random() + Math.random() - 1.5) * 70;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
      im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  }
  return ctx.createPattern(grainTile, "repeat");
}

function applyFilter(ctx, W, H) {
  ctx.save();
  // 偏暖、发灰，像随手拍的手机照片
  ctx.globalCompositeOperation = "soft-light";
  ctx.fillStyle = "rgba(255, 196, 120, 0.22)";
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = "screen";
  ctx.fillStyle = "rgba(34, 30, 26, 0.55)";
  ctx.fillRect(0, 0, W, H);
  // 暗角
  ctx.globalCompositeOperation = "multiply";
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.6);
  vg.addColorStop(0, "rgba(255,255,255,1)");
  vg.addColorStop(1, "rgba(120,110,100,1)");
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  // 颗粒
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = getGrainPattern(ctx);
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif';

function wrapText(ctx, text, maxW) {
  const lines = [];
  let cur = "";
  for (const ch of text) {
    if (ctx.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; }
    else cur += ch;
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawCaption(ctx, text, W, H) {
  const m = Math.min(W, H);
  const size = Math.round(m * 0.052);
  ctx.save();
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const lines = wrapText(ctx, text, W * 0.86);
  const lh = size * 1.32;
  let y = H - size * 1.4 - (lines.length - 1) * lh;
  ctx.lineJoin = "round";
  ctx.lineWidth = size * 0.18;
  ctx.strokeStyle = "rgba(0,0,0,0.78)";
  ctx.fillStyle = "#fff";
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = size * 0.3;
  for (const line of lines) {
    ctx.strokeText(line, W / 2, y);
    ctx.fillText(line, W / 2, y);
    y += lh;
  }
  ctx.restore();
}

function drawTag(ctx, text, W, H) {
  const m = Math.min(W, H);
  const size = Math.round(m * 0.032);
  ctx.save();
  ctx.font = `500 ${size}px ${FONT}`;
  const tw = ctx.measureText(text).width;
  const dot = size * 0.32, padX = size * 0.8, gap = size * 0.55;
  const bw = padX * 2 + dot * 2 + gap + tw, bh = size * 1.9;
  const x = (W - bw) / 2, y = m * 0.05;
  ctx.fillStyle = "rgba(20,20,20,0.55)";
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, bw, bh, bh / 2);
  else ctx.rect(x, y, bw, bh);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(x + padX + dot, y + bh / 2, dot, 0, Math.PI * 2);
  ctx.fill();
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + padX + dot * 2 + gap, y + bh / 2 + size * 0.04);
  ctx.restore();
}

// ---------- 合成器 ----------

export class Composer {
  constructor(canvas, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.sprites = sprites;
    this.photo = null;
    this.an = null;
    this.st = null;
    this.rare = null;
    this.grade = null;
    this.layerKey = "";
    this.layer = null;
    this.scene = null; // analyseScene 的结果
    this.cutouts = new Map(); // 物体编号 → 抠出来的照片（用来挡住奶蛙）
    this.userMask = null; // 用户涂的遮挡
    this.userCut = null;
    this.opts = { caption: "", showCaption: true, tag: "奶蛙的日常废片", filter: true };
    this.interacting = false; // 正在拖动或缩放
  }

  setPhoto(img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const k = Math.min(1, MAX_SIDE / Math.max(iw, ih));
    const c = makeCanvas(iw * k, ih * k);
    const cctx = c.getContext("2d");
    cctx.imageSmoothingQuality = "high";
    cctx.drawImage(img, 0, 0, c.width, c.height);
    this.photo = c;
    this.canvas.width = c.width;
    this.canvas.height = c.height;
    this.an = analyse(c);
    this.scene = null;
    this.cutouts.clear();
    this.userMask = null;
    this.userCut = null;
  }

  setScene(scene) {
    this.scene = scene;
    this.cutouts.clear();
  }

  // 把某个物体从照片里抠出来（分割结果放大到照片尺寸，边缘自然变软）
  cutout(idx) {
    if (this.cutouts.has(idx)) return this.cutouts.get(idx);
    const { mask, objects } = this.scene;
    const o = objects[idx];
    const W = this.an.W, H = this.an.H;
    const padX = o.w * 0.08, padY = o.h * 0.08;
    const x0 = Math.max(0, Math.floor(o.x - padX)), y0 = Math.max(0, Math.floor(o.y - padY));
    const x1 = Math.min(W, Math.ceil(o.x + o.w + padX)), y1 = Math.min(H, Math.ceil(o.y + o.h + padY));
    const mx0 = Math.floor(x0 / mask.sx), my0 = Math.floor(y0 / mask.sy);
    const mx1 = Math.min(mask.w, Math.ceil(x1 / mask.sx)), my1 = Math.min(mask.h, Math.ceil(y1 / mask.sy));
    const mw = Math.max(1, mx1 - mx0), mh = Math.max(1, my1 - my0);
    const small = makeCanvas(mw, mh);
    const sctx = small.getContext("2d");
    const im = sctx.createImageData(mw, mh);
    let bin = new Uint8Array(mw * mh);
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        if (mask.data[(my0 + y) * mask.w + mx0 + x] === o.seg) bin[y * mw + x] = 1;
      }
    }
    // 闭运算：先膨胀再腐蚀，把分割图上的小洞、细缝（比如长椅木条之间）补上，边缘不会碎
    const morph = (src, r, dilate) => {
      const out = new Uint8Array(mw * mh);
      for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
        let v = dilate ? 0 : 1;
        for (let dy = -r; dy <= r && (dilate ? !v : v); dy++) for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx, yy = y + dy;
          const s = xx < 0 || yy < 0 || xx >= mw || yy >= mh ? (dilate ? 0 : 1) : src[yy * mw + xx];
          if (dilate && s) { v = 1; break; }
          if (!dilate && !s) { v = 0; break; }
        }
        out[y * mw + x] = v;
      }
      return out;
    };
    const r = 2;
    bin = morph(morph(bin, r, true), r, false);
    // 家具、车这种实心的东西：每一行从最左填到最右，分割漏掉的大洞也补上
    const SOLID = ["chair", "sofa", "dining table", "car", "bus", "train", "tv", "boat"];
    if (SOLID.includes(mask.labels[o.seg])) {
      for (let y = 0; y < mh; y++) {
        let a = -1, b = -1;
        for (let x = 0; x < mw; x++) if (bin[y * mw + x]) { if (a < 0) a = x; b = x; }
        if (a >= 0) for (let x = a; x <= b; x++) bin[y * mw + x] = 1;
      }
    }
    for (let i = 0; i < mw * mh; i++) if (bin[i]) im.data[i * 4 + 3] = 255;
    sctx.putImageData(im, 0, 0);
    const big = makeCanvas(x1 - x0, y1 - y0);
    const bctx = big.getContext("2d");
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = "high";
    // 分割图的格子对应的照片区域
    bctx.drawImage(small, mx0 * mask.sx - x0, my0 * mask.sy - y0, mw * mask.sx, mh * mask.sy);
    bctx.globalCompositeOperation = "source-in";
    bctx.drawImage(this.photo, -x0, -y0);
    const cut = { canvas: big, x: x0, y: y0 };
    this.cutouts.set(idx, cut);
    return cut;
  }

  // 用户涂抹遮挡：brush 画在 userMask 上，之后调用 updateUserCut
  ensureUserMask() {
    if (!this.userMask) this.userMask = makeCanvas(this.an.W, this.an.H);
    return this.userMask;
  }

  updateUserCut() {
    if (!this.userMask) { this.userCut = null; return; }
    const c = makeCanvas(this.an.W, this.an.H);
    const cctx = c.getContext("2d");
    cctx.drawImage(this.userMask, 0, 0);
    cctx.globalCompositeOperation = "source-in";
    cctx.drawImage(this.photo, 0, 0);
    this.userCut = c;
  }

  clearUserMask() {
    this.userMask = null;
    this.userCut = null;
  }

  roll(forceShot) {
    this.rare = rollRare();
    this.st = rollShot(this.an, this.sprites, forceShot);
    if (Math.random() < 0.3 && this.st.shot !== "peek" && this.st.shot !== "passby") this.st.flip = true;
    this.regrade();
  }

  regrade() {
    this.grade = gradeParams(this.an, this.st, this.sprites[this.st.sprite], this.rare);
  }

  // 奶蛙在画面里的大概范围（拖动时判断有没有点到它）
  hitBox() {
    const st = this.st, spr = this.sprites[st.sprite];
    const w = st.h * (spr.w / spr.h);
    return { x: st.cx - w / 2, y: st.cy - st.h / 2, w, h: st.h };
  }

  buildLayer() {
    const { st, an } = this;
    const spr = this.sprites[st.sprite];
    const w = st.h * (spr.w / spr.h), h = st.h;
    const pad = st.blur * 3 + st.motion + 4;
    const cos = Math.abs(Math.cos(st.rot * DEG)), sin = Math.abs(Math.sin(st.rot * DEG));
    const bw = w * cos + h * sin, bh = w * sin + h * cos;
    let x0 = Math.floor(st.cx - bw / 2 - pad), y0 = Math.floor(st.cy - bh / 2 - pad);
    let x1 = Math.ceil(st.cx + bw / 2 + pad), y1 = Math.ceil(st.cy + bh / 2 + pad);
    // 只裁掉离画面很远的部分；留一圈余量，拖动时直接挪这张图也不会露出缺口
    const mx = an.W * 0.25, my = an.H * 0.25;
    x0 = Math.max(x0, -mx); y0 = Math.max(y0, -my);
    x1 = Math.min(x1, an.W + mx); y1 = Math.min(y1, an.H + my);
    if (x1 <= x0 || y1 <= y0) return null;
    // 糊得厉害时用半分辨率算，快很多，看不出区别
    let ls = st.blur + st.motion / 4 > 10 ? 0.5 : 1;
    // 屏幕预览限制像素数（手机屏幕本来也显示不了更多细节）；保存图片时才按原尺寸算
    if (!this.finalQuality) ls = Math.min(ls, Math.sqrt(PREVIEW_BUDGET / ((x1 - x0) * (y1 - y0))));
    const lw = Math.round((x1 - x0) * ls), lh = Math.round((y1 - y0) * ls);
    const c = makeCanvas(lw, lh);
    const lctx = c.getContext("2d", { willReadFrequently: true });
    lctx.imageSmoothingQuality = "high";
    lctx.setTransform(ls, 0, 0, ls, -x0 * ls, -y0 * ls);
    lctx.translate(st.cx, st.cy);
    lctx.rotate(st.rot * DEG);
    lctx.scale(st.flip ? -1 : 1, 1);
    lctx.drawImage(gradeSprite(spr, this.grade), -w / 2, -h / 2, w, h);
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    const img = lctx.getImageData(0, 0, lw, lh);
    const grain = an.noise * 0.9 * (this.opts.filter ? 0.7 : 1);
    // 身后那块照片，缩小再放大当作模糊，用来给边缘染色
    const tiny = makeCanvas(Math.max(2, lw / 12), Math.max(2, lh / 12));
    const tctx = tiny.getContext("2d", { willReadFrequently: true });
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(this.photo, x0, y0, x1 - x0, y1 - y0, 0, 0, tiny.width, tiny.height);
    const bg = { data: tctx.getImageData(0, 0, tiny.width, tiny.height).data, w: tiny.width, h: tiny.height };
    const wrapR = this.rare && this.rare.ghost ? 0 : Math.max(1.5, w * 0.025) * ls;
    blurAndGrain(img, st.blur * ls, st.motion * ls, grain, bg, wrapR);
    lctx.putImageData(img, 0, 0);
    return { canvas: c, x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: st.cx, cy: st.cy, sh: st.h };
  }

  drawShadow() {
    const { st, an, ctx } = this;
    if (!st.shadow || (this.rare && this.rare.ghost)) return;
    const spr = this.sprites[st.sprite];
    const w = st.h * (spr.w / spr.h);
    const fx = st.cx - Math.sin(st.rot * DEG) * (st.h / 2);
    const fy = st.cy + Math.cos(st.rot * DEG) * (st.h / 2) - st.h * 0.008;
    const a = 0.5 * clamp(0.4 + an.lum * 1.2, 0.4, 1);
    const sw = w * 0.85;
    ctx.save();
    // 影子朝背光的方向拖长一点
    ctx.translate(fx - an.dir * sw * 0.18, fy);
    ctx.scale(1 + Math.abs(an.dir) * 0.35, 0.14);
    let g = ctx.createRadialGradient(0, 0, 0, 0, 0, sw / 2);
    g.addColorStop(0, `rgba(0,0,0,${a})`);
    g.addColorStop(0.55, `rgba(0,0,0,${a * 0.45})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(-sw / 2, -sw / 2, sw, sw);
    // 脚底贴地的那一圈深一点
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, sw * 0.3);
    g.addColorStop(0, `rgba(0,0,0,${a * 0.7})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(-sw / 2, -sw / 2, sw, sw);
    ctx.restore();
  }

  // 保存用：按原尺寸重算一次
  renderFinal() {
    this.finalQuality = true;
    this.render();
    this.finalQuality = false;
  }

  render() {
    if (!this.photo) return;
    const { ctx, an, st } = this;
    const shapeKey = JSON.stringify([st.sprite, st.rot, st.flip, st.blur, st.motion, this.grade, this.opts.filter, this.rare && this.rare.id, !!this.finalQuality]);
    const key = JSON.stringify([shapeKey, st.cx, st.cy, st.h]);
    // 拖动、缩放的时候：不重算，直接把上一张算好的奶蛙挪过去、放大缩小（松手后再精细重算）
    const reuse = this.interacting && this.layer && this.layer.shapeKey === shapeKey;
    if (!reuse && key !== this.layerKey) {
      this.layer = this.buildLayer();
      if (this.layer) this.layer.shapeKey = shapeKey;
      this.layerKey = key;
    }
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(this.photo, 0, 0);
    this.drawShadow();
    if (this.layer) {
      ctx.globalAlpha = this.rare && this.rare.ghost ? 0.55 : 1;
      const L = this.layer, k = st.h / L.sh;
      ctx.drawImage(L.canvas, st.cx + (L.x - L.cx) * k, st.cy + (L.y - L.cy) * k, L.w * k, L.h * k);
      ctx.globalAlpha = 1;
    }
    // 挡在奶蛙前面的东西，原样盖回去
    if (this.scene && st.occ) {
      for (const idx of st.occ) {
        const cut = this.cutout(idx);
        ctx.drawImage(cut.canvas, cut.x, cut.y);
      }
    }
    if (this.userCut) ctx.drawImage(this.userCut, 0, 0);
    // 涂抹模式下，把涂过的地方标成半透明黄色
    if (this.opts.paintPreview && this.userMask) {
      if (!this.maskTint || this.maskTintSrc !== this.userCut) {
        this.maskTint = makeCanvas(an.W, an.H);
        const t = this.maskTint.getContext("2d");
        t.drawImage(this.userMask, 0, 0);
        t.globalCompositeOperation = "source-in";
        t.fillStyle = "rgba(245, 197, 24, 0.45)";
        t.fillRect(0, 0, an.W, an.H);
        this.maskTintSrc = this.userCut;
      }
      ctx.drawImage(this.maskTint, 0, 0);
    }
    ctx.restore();
    if (this.opts.filter) applyFilter(ctx, an.W, an.H);
    if (this.opts.showCaption) {
      if (this.opts.tag) drawTag(ctx, this.opts.tag, an.W, an.H);
      if (this.opts.caption) drawCaption(ctx, this.opts.caption, an.W, an.H);
    }
  }
}
