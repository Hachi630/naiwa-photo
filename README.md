# 奶蛙闯进你的照片 naiwa-photo

[中文](#中文) | [English](#english)

---

## 中文

上传一张照片，奶蛙会看懂照片里有什么，然后找个地方待着：站在人旁边合影、躲在椅子后面、站在咖啡杯旁边……

纯前端，不调用任何 AI 接口，不用服务器，照片不会离开浏览器。识别用的两个小模型也在浏览器里跑（首次打开要下载约 11MB，之后浏览器会缓存）。模型和运行库会同时从本站、npmmirror、jsDelivr 下载，哪个快用哪个，下完校验 SHA-256，所以国内也能比较快地打开。

### 运行

任何静态服务器都可以，比如：

```powershell
python -m http.server 8137 --bind 127.0.0.1
```

然后打开 <http://127.0.0.1:8137/>。（直接双击 `index.html` 不行，浏览器不允许 `file://` 加载 JS 模块。）

部署：把整个文件夹放到 GitHub Pages、Cloudflare Pages、Vercel 之类的静态托管上即可。

### 它怎么做的

1. **看懂照片**（`scene.js`）：在浏览器里跑两个 Google MediaPipe 模型
   - 物体识别 EfficientDet-Lite0：认出人、椅子、桌子、沙发、床、杯子、电脑、猫狗、车……
   - 语义分割 DeepLab v3：每个像素是人 / 椅子 / 桌子 / 沙发……，用来做遮挡
2. **决定怎么摆**（`place.js`）：每种物体一条规则

   | 照片里有 | 奶蛙 |
   | --- | --- |
   | 人（全身） | 站旁边，脚踩同一条地面线，和人差不多高 |
   | 人（半身/自拍） | 并排合影，被人挡住一点 |
   | 椅子、桌子、沙发、长椅、车 | 躲在后面，被挡住下半身 |
   | 床、沙发 | 站在上面 |
   | 杯子、碗、瓶子、电脑、猫狗 | 迷你奶蛙站在旁边 |
   | 什么都没认出来 | 随机出镜方式（站、背影、探头、怼脸、路过、藏起来） |

   头被挡住、太小、跑出画面的摆法会自动跳过。"再来一张"会轮流换不同的物体。
3. **透视**：按画面里的人和家具估一条地平线，奶蛙往下拖变大、往上拖变小。
4. **遮挡**：比奶蛙更近的东西，用分割结果把那块照片盖回到奶蛙上面。家具、车会先补洞，边缘不碎。
5. **调色和融合**：按所在位置的亮度、颜色、光的方向调色；接触阴影朝背光方向拖长；边缘染上一点背景色（light wrap）；跟照片一致的模糊和噪点；最后整张图加"废片滤镜"。
6. **字幕**：跟着物体走（床："你的床现在归我了"），没有物体就随机，照片偏暗时出深夜的句子。
7. **稀有奶蛙**：粉红奶蛙 2%、蓝莓奶蛙 1.5%、幽灵奶蛙 1.5%。

### 怎么玩

| 操作 | 效果 |
| --- | --- |
| 🎲 再来一张 | 换一种摆法、换一句字幕 |
| 点一下照片 | 奶蛙站过去（点在桌面上就站在桌面上） |
| 拖动 | 挪位置，往下拖变大、往上拖变小 |
| 双指 / 滚轮 | 缩放 |
| 🖌 涂遮挡 | 在想挡住奶蛙的东西上涂一涂 |
| 换句话 / 换姿势 / 翻转 | 字面意思 |
| 字幕、废片滤镜 | 开关 |
| 保存图片 | 手机上弹出分享菜单（可存相册），电脑上直接下载 |

### 文件

- `index.html`、`style.css`：页面
- `js/app.js`：上传、按钮、点击放置、拖动、缩放、涂抹、保存
- `js/scene.js`：加载模型、识别物体和分割
- `js/place.js`：按物体摆放的规则、透视、谁挡住谁
- `js/compose.js`：照片分析、随机出镜方式、调色、模糊、遮挡、合成
- `js/captions.js`：独白文案，随便加
- `assets/naiwa/`：奶蛙高清图，来自 naiwa-buddy 的 `assets/hd/`
- `vendor/mediapipe/`：MediaPipe Tasks Vision 1.3.0 运行库（Apache-2.0）
- `models/`：`efficientdet_lite0.tflite`、`deeplab_v3.tflite`（MediaPipe 官方模型）

### 换模型文件时

`scene.js` 里的 `FILES` 写了每个文件的大小和 SHA-256，jsDelivr 地址钉在某个提交上。换了模型要一起更新，否则镜像下的文件会因为校验不对被丢掉（会退回本站，但就没加速了）。

### 想调效果

- 每种物体怎么摆、奶蛙多大：`place.js` 顶部的 `RULES`
- 各出镜方式出现的概率：`compose.js` 顶部的 `SHOTS`
- 稀有奶蛙的概率和颜色：`RARES`
- 每种出镜方式的大小、位置范围：`rollShot`
- 滤镜强度：`applyFilter`

### 已知局限

- 分割图精度不高（约 640 像素），细的东西（栏杆、头发、椅子腿）挡得不准。
- 认错东西时会摆歪，点一下照片就能挪。
- 目前只有站姿图，没有坐、趴、躺的姿势。
- 网络慢时模型可能下载很久：最多等 6 秒就先随机放一只奶蛙，模型下完后点「再来一张」就会按照片摆放。

---

## English

Upload a photo and naiwa works out what's in it, then finds somewhere to hang out: posing next to people, hiding behind a chair, standing beside your coffee cup…

Front-end only. No AI APIs, no server, and your photo never leaves the browser. The two small recognition models also run in the browser (about 11MB to download the first time, cached after that). The models and runtime are fetched from this site, npmmirror and jsDelivr at once; the fastest source wins and the file is checked against its SHA-256, so it loads reasonably fast from mainland China too.

### Run

Any static server works, for example:

```powershell
python -m http.server 8137 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8137/>. (Double-clicking `index.html` won't work: browsers don't load JS modules over `file://`.)

To deploy, put the whole folder on any static host such as GitHub Pages, Cloudflare Pages or Vercel.

### How it works

1. **Understand the photo** (`scene.js`): two Google MediaPipe models run in the browser
   - Object detection, EfficientDet-Lite0: people, chairs, tables, sofas, beds, cups, laptops, cats, dogs, cars…
   - Semantic segmentation, DeepLab v3: labels each pixel as person / chair / table / sofa… for occlusion
2. **Decide where to put naiwa** (`place.js`): one rule per kind of object

   | In the photo | naiwa |
   | --- | --- |
   | Person (full body) | Stands beside them on the same ground line, about the same height |
   | Person (half body / selfie) | Group photo, partly behind the person |
   | Chair, table, sofa, bench, car | Hides behind it, lower body covered |
   | Bed, sofa | Stands on it |
   | Cup, bowl, bottle, laptop, cat, dog | Mini naiwa stands next to it |
   | Nothing recognised | Random shot (stand, back view, peek, close-up, pass-by, hidden) |

   Placements that hide the head, are too small or fall out of frame are skipped. "Again" cycles through different objects.
3. **Perspective**: a horizon is estimated from the people and furniture in the photo, so dragging naiwa down makes it bigger and dragging up makes it smaller.
4. **Occlusion**: anything closer than naiwa is cut out of the photo using the segmentation and drawn back on top. Furniture and cars have their holes filled first, so edges don't break up.
5. **Colour and blending**: graded to the brightness, colour and light direction where it stands; a contact shadow stretched away from the light; background colour bleeding onto the edges (light wrap); blur and grain matched to the photo; then a lo-fi filter over the whole image.
6. **Captions**: tied to the object (bed: "your bed is mine now"), random otherwise, with late-night lines for dark photos.
7. **Rare naiwa**: pink 2%, blueberry 1.5%, ghost 1.5%.

### Controls

| Action | Effect |
| --- | --- |
| 🎲 再来一张 (again) | New placement and caption |
| Tap the photo | naiwa walks there (tap a tabletop and it stands on the table) |
| Drag | Move; down is bigger, up is smaller |
| Pinch / mouse wheel | Resize |
| 🖌 涂遮挡 (paint to hide) | Paint over whatever should be in front of naiwa |
| 换句话 / 换姿势 / 翻转 | New caption / next pose / flip |
| 字幕, 废片滤镜 | Toggle captions / lo-fi filter |
| 保存图片 (save) | Share sheet on phones (save to photos), download on desktop |

### Files

- `index.html`, `style.css`: the page
- `js/app.js`: upload, buttons, tap to place, drag, resize, painting, saving
- `js/scene.js`: model loading, detection and segmentation
- `js/place.js`: per-object placement rules, perspective, what covers what
- `js/compose.js`: photo analysis, random shots, colour grading, blur, occlusion, compositing
- `js/captions.js`: caption lines, add as many as you like
- `assets/naiwa/`: HD naiwa sprites, from naiwa-buddy's `assets/hd/`
- `vendor/mediapipe/`: MediaPipe Tasks Vision 1.3.0 runtime (Apache-2.0)
- `models/`: `efficientdet_lite0.tflite`, `deeplab_v3.tflite` (official MediaPipe models)

### Changing the model files

`FILES` in `scene.js` lists each file's size and SHA-256, and the jsDelivr URLs are pinned to a commit. Update them together when you swap a model, or mirror downloads fail the check (it falls back to this site, just without the speed-up).

### Tuning

- How each object is used and how big naiwa is: `RULES` at the top of `place.js`
- How often each shot appears: `SHOTS` at the top of `compose.js`
- Rare naiwa odds and colours: `RARES`
- Size and position ranges per shot: `rollShot`
- Filter strength: `applyFilter`

### Known limits

- The segmentation is coarse (about 640px), so thin things (railings, hair, chair legs) don't occlude accurately.
- Misrecognised objects lead to odd placements; tap the photo to move naiwa.
- Only standing sprites so far: no sitting, lying or leaning poses.
- On slow networks the models can take a while: after 6 seconds naiwa is placed at random, and once the models arrive "again" uses the photo.
