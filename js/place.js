// 按照片里认出来的东西决定奶蛙站哪、多大、被谁挡住。
// 奶蛙按"真人大小的玩偶服"来算（约 1.7 米），小物件旁边则是迷你奶蛙。

import { rollShot } from "./compose.js";

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 每种物体：怎么摆（beside 旁边 / behind 后面被挡 / on 站在上面），奶蛙高度 = 物体框高 × size
const RULES = {
  person: { modes: ["beside", "beside", "behind"], size: 0.97, full: true, w: 6, cap: "person" },
  "dining table": { modes: ["behind"], size: 2.4, maxW: 1.2, full: true, w: 5, cap: "table" },
  couch: { modes: ["behind", "on"], size: 2.1, maxW: 0.9, full: true, w: 5, cap: "couch" },
  bed: { modes: ["on"], size: 1.6, maxW: 0.8, full: true, w: 5, cap: "bed" },
  chair: { modes: ["behind", "beside"], size: 1.9, full: true, w: 3, cap: "chair" },
  bench: { modes: ["beside", "behind"], size: 2.1, full: true, w: 3, cap: "bench" },
  car: { modes: ["beside", "behind"], size: 1.12, full: true, w: 3, cap: "car" },
  bus: { modes: ["beside"], size: 0.55, full: true, w: 2, cap: "car" },
  bicycle: { modes: ["beside", "behind"], size: 1.6, full: true, w: 3, cap: "bike" },
  motorcycle: { modes: ["beside", "behind"], size: 1.5, full: true, w: 3, cap: "bike" },
  "potted plant": { modes: ["beside", "behind"], size: 1.5, w: 2, cap: "plant" },
  cat: { modes: ["beside"], size: 1.25, w: 5, cap: "pet" },
  dog: { modes: ["beside"], size: 1.2, w: 5, cap: "pet" },
  cup: { modes: ["beside"], size: 1.35, w: 5, cap: "cup" },
  "wine glass": { modes: ["beside"], size: 1.2, w: 3, cap: "cup" },
  bottle: { modes: ["beside", "behind"], size: 0.95, w: 3, cap: "cup" },
  bowl: { modes: ["beside"], size: 2.4, w: 4, cap: "bowl" },
  laptop: { modes: ["beside"], size: 1.35, w: 5, cap: "screen" },
  tv: { modes: ["beside"], size: 1.1, w: 2, cap: "screen" },
  book: { modes: ["beside"], size: 2.0, w: 1, cap: "book" },
  "teddy bear": { modes: ["beside"], size: 1.1, w: 4, cap: "teddy" },
  vase: { modes: ["beside"], size: 1.2, w: 2, cap: "plant" },
};

const K = 0.95; // 平视拍摄时，地平线大约在站着的人头顶附近：脚到地平线的距离 ≈ 0.95 × 身高

function aspect(sprites, name) {
  return sprites[name].w / sprites[name].h;
}

// 奶蛙在物体左边就朝右看，反之朝左
function facing(onLeft) {
  return onLeft ? pick(["look_right", "look_right", "side_right", "front"]) : pick(["look", "look", "side", "front"]);
}

function baseState(an, extra) {
  const m = Math.min(an.W, an.H);
  const softness = clamp(1 - (Math.log10(Math.max(an.lapVar, 1)) - 1.2) / 1.6, 0, 1);
  return {
    shot: "object", sprite: "front", cx: 0, cy: 0, h: 0, rot: 0, flip: false,
    blur: m * (0.0006 + 0.0035 * softness), motion: 0, shadow: true, side: null,
    behind: [], hz: null, ...extra,
  };
}

function setFoot(st, foot) {
  st.cy = foot - st.h / 2;
  st.hz = foot - K * st.h;
}

function makeForObject(scene, an, sprites, idx, mode) {
  const o = scene.objects[idx];
  const rule = RULES[o.label];
  const W = an.W, H = an.H;
  const cutOff = o.y + o.h > H * 0.97; // 物体底部被画面截掉了（比如半身自拍）
  const st = baseState(an, { anchor: rule.cap, objIdx: idx });

  if (o.label === "person" && cutOff) {
    // 半身照：和人并排合影，头顶和人差不多高，下半身出画
    const onLeft = o.x + o.w / 2 > W / 2;
    st.sprite = onLeft ? pick(["look_right", "front"]) : pick(["look", "front"]);
    const a = aspect(sprites, st.sprite);
    st.h = (o.w * rand(0.8, 1.0)) / a / 0.62; // 奶蛙肩宽约是身体图宽度的 62%
    const w = st.h * a;
    st.cx = onLeft ? o.x - w * rand(0.2, 0.35) : o.x + o.w + w * rand(0.2, 0.35);
    st.cy = o.y + o.h * rand(0.0, 0.1) + st.h / 2;
    st.shadow = false;
    st.behind = [idx];
    st.hz = null;
    st.anchor = "selfie";
    return st;
  }

  let h = o.h * rule.size;
  if (rule.maxW) h = Math.min(h, (o.w * rule.maxW) / 0.45);
  h = clamp(h, H * 0.05, H * 1.1);
  const bottom = o.y + o.h;

  // 站在桌面、床面上的（迷你奶蛙、或者 on），脚下那个面不算遮挡
  st.standOn = mode === "on" || (mode === "beside" && !rule.full);
  if (mode === "on") {
    st.sprite = pick(["front", "look", "look_right", "back", "cross_arms"]);
    st.h = h;
    st.cx = o.x + o.w * rand(0.3, 0.7);
    setFoot(st, o.y + o.h * rand(0.45, 0.6));
  } else if (mode === "behind") {
    st.sprite = pick(["front", "look", "look_right", "cross_arms"]);
    st.h = h * 0.94; // 在后面，稍微远一点
    st.cx = o.x + o.w * rand(0.25, 0.75);
    // 站在物体后面的地上：比物体底边稍高一点（更远），腿被物体挡住
    const foot = bottom - o.h * rand(0.06, 0.2);
    setFoot(st, foot);
    st.behind = o.seg >= 0 ? [idx] : [];
  } else {
    // beside：站在旁边，脚和物体底部在同一条线上
    const roomL = o.x, roomR = W - (o.x + o.w);
    const onLeft = roomL > roomR ? Math.random() < 0.75 : Math.random() < 0.25;
    st.sprite = facing(onLeft);
    st.h = h;
    const w = st.h * aspect(sprites, st.sprite);
    const gap = w * rand(-0.05, 0.15);
    st.cx = onLeft ? o.x - w / 2 - gap : o.x + o.w + w / 2 + gap;
    setFoot(st, bottom - o.h * rand(0, 0.03));
  }
  // 头别顶出画面：太高就缩小（脚不动）
  const foot = st.cy + st.h / 2;
  if (foot - st.h < H * 0.04) {
    st.h = Math.max(H * 0.08, foot - H * 0.04);
    setFoot(st, foot);
  }
  // 别跑出画面太多
  const w = st.h * aspect(sprites, st.sprite);
  st.cx = clamp(st.cx, w * 0.1, W - w * 0.1);
  if (Math.random() < 0.15 && st.sprite === "front") st.flip = true;
  return st;
}

// 画面里"真人大小"参照物给出的地平线（用来让随便放的奶蛙也有合理大小）
function sceneHorizon(scene) {
  const hz = [];
  for (const o of scene.objects) {
    const r = RULES[o.label];
    if (!r || !r.full || o.y + o.h > 0.97 * scene.H) continue;
    hz.push(o.y + o.h - K * o.h * r.size);
  }
  if (!hz.length) return null;
  hz.sort((a, b) => a - b);
  return hz[Math.floor(hz.length / 2)];
}

// 所有可选的出镜方式，带权重
export function buildCandidates(scene, an, sprites) {
  const list = [];
  if (scene) {
    scene.H = an.H;
    scene.W = an.W;
    // 同一种东西很多（比如一屋子椅子）时，每个的权重分摊，免得一直是它
    const count = {};
    for (const o of scene.objects) count[o.label] = (count[o.label] || 0) + 1;
    scene.objects.forEach((o, idx) => {
      const r = RULES[o.label];
      if (!r) return;
      const cut = o.y + o.h > an.H * 0.97;
      if (cut && o.label !== "person") return; // 底部被截掉的东西看不出地面在哪
      if (o.label === "person" && o.score < 0.5) return; // 人的误检比较多
      if (o.w * o.h < an.W * an.H * 0.004) return; // 太小的不要
      for (const mode of new Set(r.modes)) {
        if (mode === "behind" && o.seg < 0) continue;
        if (mode === "behind" && o.label === "person" && o.w / o.h > 0.55) continue; // 坐着、蹲着的人后面不好站
        list.push({ w: (r.w * o.score) / Math.sqrt(count[o.label]), make: () => makeForObject(scene, an, sprites, idx, mode), key: `${idx}-${mode}` });
      }
    });
  }
  const hasObj = list.length > 0;
  const hz = scene ? sceneHorizon(scene) : null;
  const free = (shot, w) => ({
    w, key: shot,
    make: () => {
      const st = rollShot(an, sprites, shot);
      st.behind = [];
      if (shot === "stand" || shot === "back" || shot === "tiny") {
        const foot = st.cy + st.h / 2;
        if (hz != null && foot - hz > an.H * 0.05 && shot !== "tiny") {
          st.h = (foot - hz) / K;
          st.cy = foot - st.h / 2;
        }
        st.hz = foot - K * st.h;
      }
      return st;
    },
  });
  // 特写、路过这些"离镜头很近"的玩法保留，有物体时少出一点
  list.push(free("closeup", hasObj ? 1.2 : 3), free("passby", hasObj ? 1 : 3), free("peek", hasObj ? 1 : 4));
  if (!hasObj) list.push(free("stand", 7), free("back", 3), free("tiny", 2));
  else list.push(free("tiny", 0.6));
  return list;
}

// 按权重洗牌：连续点"再来一张"时轮流用不同的物体
export function shuffleWeighted(list) {
  return list
    .map((c) => ({ c, k: Math.pow(Math.random(), 1 / Math.max(c.w, 0.01)) }))
    .sort((a, b) => b.k - a.k)
    .map((x) => x.c);
}

// 谁挡在奶蛙前面：物体和奶蛙重叠，而且物体的底边比奶蛙的脚更靠下（更近）
export function occludersFor(scene, st, sprites) {
  if (!scene || st.shot === "closeup" || st.shot === "passby" || st.shot === "peek") return [];
  const w = st.h * aspect(sprites, st.sprite);
  const nb = { x: st.cx - w / 2, y: st.cy - st.h / 2, w, h: st.h };
  const foot = st.cy + st.h / 2;
  const out = new Set(st.behind || []);
  // 脚踩着的那个东西（桌面、床面）不会挡住自己
  const { mask } = scene;
  const fx = Math.floor(clamp(st.cx, 0, scene.W - 1) / mask.sx);
  const fy = Math.floor(clamp(foot - st.h * 0.03, 0, scene.H - 1) / mask.sy);
  const underFoot = mask.data[Math.min(mask.h - 1, fy) * mask.w + Math.min(mask.w - 1, fx)];
  scene.objects.forEach((o, idx) => {
    if (o.seg < 0) return;
    if (st.standOn && o.seg === underFoot && !(st.behind || []).includes(idx)) return;
    const ox = Math.min(nb.x + nb.w, o.x + o.w) - Math.max(nb.x, o.x);
    const oy = Math.min(nb.y + nb.h, o.y + o.h) - Math.max(nb.y, o.y);
    if (ox <= 0 || oy <= 0) return;
    if (o.y + o.h > foot + scene.H * 0.012) out.add(idx);
  });
  return [...out];
}

// 奶蛙有多少露在外面：返回 { head, body }，0..1。头（上 40%）被挡住的话就没意思了
export function visibility(scene, st, sprites, occ) {
  if (!scene || !occ.length) return { head: 1, body: 1 };
  const { mask, objects } = scene;
  const w = st.h * aspect(sprites, st.sprite);
  const x0 = st.cx - w * 0.35, x1 = st.cx + w * 0.35; // 身体主要在中间
  const y0 = st.cy - st.h / 2, y1 = st.cy + st.h / 2;
  let hv = 0, ht = 0, bv = 0, bt = 0;
  const step = Math.max(mask.sx, (x1 - x0) / 24);
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const isHead = y < y0 + st.h * 0.4;
      if (x < 0 || y < 0 || x >= scene.W || y >= scene.H) {
        // 出画：头出画算看不见；身体出画（比如下半身）不扣分
        if (isHead) ht++;
        continue;
      }
      const mx = Math.min(mask.w - 1, Math.floor(x / mask.sx)), my = Math.min(mask.h - 1, Math.floor(y / mask.sy));
      const v = mask.data[my * mask.w + mx];
      let hidden = false;
      for (const i of occ) {
        const o = objects[i];
        if (v === o.seg && x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) { hidden = true; break; }
      }
      if (isHead) { ht++; if (!hidden) hv++; } else { bt++; if (!hidden) bv++; }
    }
  }
  return { head: ht ? hv / ht : 0, body: bt ? bv / bt : 0 };
}

// 透视：脚往下挪就变大，往上挪就变小（按当前的地平线）
export function perspectiveResize(st, an) {
  if (st.hz == null) return;
  const foot = st.cy + st.h / 2;
  const minFoot = st.hz + an.H * 0.02;
  const f = Math.max(foot, minFoot);
  st.h = clamp((f - st.hz) / K, an.H * 0.03, an.H * 1.6);
  st.cy = foot - st.h / 2;
}

export function canPerspective(st) {
  return st.hz != null;
}

// 手动缩放后，按新大小重新定地平线
export function resetHorizon(st) {
  if (st.hz == null) return;
  st.hz = st.cy + st.h / 2 - K * st.h;
}

// 点一下照片：奶蛙站到那里
export function placeAt(st, an, sprites, x, y) {
  if (st.hz == null || st.shot === "closeup" || st.shot === "passby" || st.shot === "peek") {
    // 特写、路过这些不是站在地上的，点一下就改成正常站着
    const h = an.H * 0.45;
    Object.assign(st, { shot: "stand", sprite: "front", rot: 0, motion: 0, shadow: true, behind: [], h });
    st.blur = Math.min(st.blur, Math.min(an.W, an.H) * 0.003);
    st.hz = y - K * h;
  }
  st.cx = x;
  st.cy = y - st.h / 2;
  st.behind = [];
  st.standOn = true; // 点在桌面上就站在桌面上
  perspectiveResize(st, an);
}
