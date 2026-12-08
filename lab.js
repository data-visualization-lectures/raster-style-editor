// ラスター・データ・エディタ：単バンドと衛星画像のページで共有する部品

export const GSI_PALE = 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png';
export const GSI_ATTR = '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a>';
export const OL_VERSION = '10.11.0';

export const RAMPS = {
  ylorrd: {name: '黄→橙→赤', c: ['#ffffcc', '#fed976', '#fd8d3c', '#e31a1c', '#800026']},
  ylgnbu: {name: '黄→緑→青', c: ['#ffffd9', '#c7e9b4', '#41b6c4', '#225ea8', '#081d58']},
  viridis: {name: 'viridis（紫→緑→黄）', c: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725']},
  magma: {name: 'magma（黒→紫→橙→白）', c: ['#000004', '#51127c', '#b73779', '#fc8961', '#fcfdbf']},
  gray: {name: '灰（明→暗）', c: ['#f5f5f5', '#1a1a1a']},
  rdylgn: {name: '赤→黄→緑（中央で分かれる）', c: ['#a50026', '#f46d43', '#ffffbf', '#66bd63', '#006837']},
  brbg: {name: '茶→白→青緑（中央で分かれる）', c: ['#8c510a', '#d8b365', '#f5f5f5', '#5ab4ac', '#01665e']},
  rdbu: {name: '赤→白→青（中央で分かれる）', c: ['#b2182b', '#ef8a62', '#f7f7f7', '#67a9cf', '#2166ac']}
};

export const $ = id => document.getElementById(id);
export const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const rgb2hex = a => '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

export function rampColors(key, reverse) {
  const c = RAMPS[key].c.slice();
  return reverse ? c.reverse() : c;
}
/** 配色の 0〜1 の位置の色 */
export function sampleRamp(cols, t) {
  const p = Math.min(Math.max(t, 0), 1) * (cols.length - 1);
  const i = Math.min(Math.floor(p), cols.length - 2);
  const a = hex2rgb(cols[i]);
  const b = hex2rgb(cols[i + 1]);
  return rgb2hex(a.map((v, k) => v + (b[k] - v) * (p - i)));
}
/** 有効数字3桁程度に丸める */
export function nice(v) {
  if (v === 0) return 0;
  const m = Math.pow(10, Math.floor(Math.log10(Math.abs(v))) - 2);
  return Math.round(Math.round(v / m) * m * 1e6) / 1e6;
}
export const fmt = v => nice(v).toLocaleString('ja-JP', {maximumFractionDigits: 3});

// 値の目盛りの取り方（スライダーとヒストグラムの横軸、色の割り当てに使う）
export const SCALES = {
  linear: {name: 'そのまま（線形）', f: v => v, inv: v => v},
  sqrt: {name: '平方根', f: v => Math.sqrt(Math.max(v, 0)), inv: v => v * v},
  log: {name: '対数', f: v => Math.log10(Math.max(v, 1e-9)), inv: v => Math.pow(10, v)}
};

/** 区間を選ぶスライダー（2つのつまみ）。位置は 0〜1 で受け渡す */
export function bindSpan(root, onChange) {
  const [lo, hi] = root.querySelectorAll('input');
  const fill = root.querySelector('.fill');
  const steps = +lo.max;
  const gap = Math.max(1, Math.round(steps * 0.01));
  function paint() {
    fill.style.left = `calc(10px + (100% - 20px) * ${lo.value / steps})`;
    fill.style.width = `calc((100% - 20px) * ${(hi.value - lo.value) / steps})`;
  }
  lo.addEventListener('input', () => {
    if (+lo.value > +hi.value - gap) lo.value = +hi.value - gap;
    paint();
    onChange(lo.value / steps, hi.value / steps);
  });
  hi.addEventListener('input', () => {
    if (+hi.value < +lo.value + gap) hi.value = +lo.value + gap;
    paint();
    onChange(lo.value / steps, hi.value / steps);
  });
  return {
    set(a, b) {
      lo.value = Math.round(a * steps);
      hi.value = Math.round(b * steps);
      paint();
    }
  };
}

export function setChips(el, v) {
  el.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === String(v)));
}

/** 値の配列から、横軸 0〜1（目盛り変換後）のヒストグラムを作る */
export function histogram(values, f, lo, hi, bins = 80) {
  const out = new Float64Array(bins);
  const a = f(lo);
  const w = f(hi) - a || 1;
  for (let i = 0; i < values.length; i++) {
    const t = (f(values[i]) - a) / w;
    if (t < 0 || t > 1) continue;
    out[Math.min(bins - 1, Math.floor(t * bins))]++;
  }
  return out;
}

/**
 * ヒストグラムを描く。
 * series: [{bins, color?}]、colorAt(t): 棒の色（1系列のとき）、marks: 縦線の位置（0〜1）、sel: 選択区間 [a, b]
 */
export function drawHistogram(canvas, {series, colorAt, marks = [], sel}) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== W * dpr) {
    canvas.width = W * dpr;
    canvas.height = H * dpr;
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--ink').trim();
  const line = css.getPropertyValue('--line').trim();
  const soft = css.getPropertyValue('--soft').trim();
  const pad = 10; // スライダーのつまみの半径に合わせる
  const x = t => pad + t * (W - pad * 2);
  if (sel) {
    g.fillStyle = soft;
    g.fillRect(x(sel[0]), 0, x(sel[1]) - x(sel[0]), H);
  }
  // 棒の高さは平方根で取り、少ない階級も見えるようにする
  const peak = Math.max(1, ...series.map(s => Math.max(...s.bins)));
  series.forEach(s => {
    const n = s.bins.length;
    const bw = (W - pad * 2) / n;
    if (series.length === 1) {
      for (let i = 0; i < n; i++) {
        const h = Math.sqrt(s.bins[i] / peak) * (H - 4);
        g.fillStyle = colorAt ? colorAt((i + 0.5) / n) : ink;
        g.fillRect(x(i / n), H - h, Math.max(1, bw - 0.5), h);
      }
      g.strokeStyle = line;
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const h = Math.sqrt(s.bins[i] / peak) * (H - 4);
        g.lineTo(x(i / n), H - h);
        g.lineTo(x((i + 1) / n), H - h);
      }
      g.stroke();
    } else {
      g.strokeStyle = s.color;
      g.lineWidth = 1.6;
      g.beginPath();
      for (let i = 0; i < n; i++) g.lineTo(x((i + 0.5) / n), H - Math.sqrt(s.bins[i] / peak) * (H - 4));
      g.stroke();
    }
  });
  g.strokeStyle = ink;
  g.lineWidth = 1;
  marks.forEach(t => {
    g.beginPath();
    g.moveTo(Math.round(x(t)) + 0.5, 0);
    g.lineTo(Math.round(x(t)) + 0.5, H);
    g.stroke();
  });
}

/** 並べ替え済みの配列から分位点を取る */
export function quantileSorted(sorted, q) {
  const p = Math.min(Math.max(q, 0), 1) * (sorted.length - 1);
  const i = Math.floor(p);
  return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * (p - i);
}

/** 自然分類（Jenks）。並べ替え済みの標本から n 階級の境目（n-1 個）を返す */
function jenksBreaks(sorted, n) {
  const m = sorted.length;
  const lower = Array.from({length: m + 1}, () => new Int32Array(n + 1));
  const variance = Array.from({length: m + 1}, () => new Float64Array(n + 1).fill(Infinity));
  for (let j = 1; j <= n; j++) {
    lower[1][j] = 1;
    variance[1][j] = 0;
  }
  for (let l = 2; l <= m; l++) {
    let sum = 0;
    let sumSq = 0;
    let w = 0;
    for (let k = 1; k <= l; k++) {
      const i3 = l - k + 1;
      const v = sorted[i3 - 1];
      w++;
      sum += v;
      sumSq += v * v;
      const ssd = sumSq - (sum * sum) / w;
      if (i3 > 1) {
        for (let j = 2; j <= n; j++) {
          const cand = ssd + variance[i3 - 1][j - 1];
          if (cand <= variance[l][j]) {
            lower[l][j] = i3;
            variance[l][j] = cand;
          }
        }
      }
    }
    lower[l][1] = 1;
    variance[l][1] = sumSq - (sum * sum) / w;
  }
  const breaks = [];
  let k = m;
  for (let j = n; j > 1; j--) {
    const idx = lower[k][j] - 1;
    breaks.unshift(sorted[idx]);
    k = idx;
  }
  return breaks;
}

export const METHODS = {
  equal: {name: '等間隔', doc: '値の範囲を同じ幅で区切ります。偏った分布では、ほとんどが1つの階級に入ります。'},
  quantile: {name: '分位数', doc: '各階級に入る数が同じになるように区切ります。差が小さい値どうしが別の色になることがあります。'},
  jenks: {name: '自然分類', doc: '値が集まっているところをまとめ、切れ目で区切ります（Jenks）。データごとに境目が変わります。'},
  geometric: {name: '等比', doc: '境目が一定の倍率で増えます。桁が大きく違う値が混ざるデータ向きです。'}
};

/** lo〜hi の範囲を n 階級に分ける境目（n-1 個）を返す。sorted は並べ替え済みの値 */
export function classBreaks(method, sorted, n, lo, hi) {
  let lower = 0;
  while (lower < sorted.length && sorted[lower] < lo) lower++;
  let upper = sorted.length;
  while (upper > lower && sorted[upper - 1] > hi) upper--;
  const inside = sorted.subarray(lower, upper);
  let b = [];
  if (method === 'quantile' && inside.length > n) {
    for (let i = 1; i < n; i++) b.push(quantileSorted(inside, i / n));
  } else if (method === 'jenks' && inside.length > n) {
    const size = Math.min(1200, inside.length);
    const sample = new Float64Array(size);
    for (let i = 0; i < size; i++) sample[i] = inside[Math.floor(((i + 0.5) / size) * inside.length)];
    b = jenksBreaks(sample, n);
  } else if (method === 'geometric' && lo > 0) {
    const r = Math.pow(hi / lo, 1 / n);
    for (let i = 1; i < n; i++) b.push(lo * Math.pow(r, i));
  } else {
    for (let i = 1; i < n; i++) b.push(lo + ((hi - lo) * i) / n);
  }
  // 同じ値が続くと色の指定が壊れるので、必ず増えていくようにする
  const out = [];
  let prev = lo;
  const eps = Math.max((hi - lo) * 1e-6, 1e-9);
  b.forEach(v => {
    const nv = Math.max(nice(v), prev + eps);
    out.push(nv);
    prev = nv;
  });
  return out;
}

/** 読みやすく整えた JSON */
export function json(o, indent = '') {
  // 短い配列は1行にまとめる
  const flat = v => Array.isArray(v) && JSON.stringify(v).length <= 96;
  return JSON.stringify(o, (k, v) => (flat(v) ? '\u0001' + JSON.stringify(v) + '\u0001' : v), 2)
    .replace(/"\\u0001(.*?)\\u0001"/g, (m, s) => JSON.parse('"' + s + '"').replace(/,/g, ', '))
    .split('\n')
    .map((l, i) => (i ? indent + l : l))
    .join('\n');
}

/** 「コードとして持ち出す」の表示とコピー */
export function bindCode({tabs, pre, copy, copied, text, onRender}) {
  let mode = tabs.querySelector('button.on').dataset.v;
  const render = () => {
    if (onRender) onRender(mode);
    const t = text(mode);
    if (pre.textContent !== t) pre.textContent = t;
  };
  tabs.addEventListener('click', e => {
    if (!e.target.dataset.v) return;
    mode = e.target.dataset.v;
    setChips(tabs, mode);
    render();
  });
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text(mode));
      copied.textContent = 'コピーしました';
    } catch {
      const r = document.createRange();
      r.selectNodeContents(pre);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      copied.textContent = '選択しました。Ctrl/⌘+C でコピーしてください';
    }
    setTimeout(() => (copied.textContent = ''), 2500);
  };
  return render;
}

/** GeoTIFF（URL または手元のファイル）を縮小して読み、バンドごとの配列を返す（統計とヒストグラム用） */
export async function readOverview(src, maxSize = 1200) {
  const tiff = typeof src === 'string' ? await GeoTIFF.fromUrl(src) : await GeoTIFF.fromBlob(src);
  const count = await tiff.getImageCount();
  const first = await tiff.getImage(0);
  let image = first;
  for (let i = 1; i < count; i++) {
    const im = await tiff.getImage(i);
    if (Math.max(im.getWidth(), im.getHeight()) < maxSize) break;
    image = im;
  }
  // 縮小版を持たない大きなファイルは、間引いて読む
  const big = Math.max(image.getWidth(), image.getHeight());
  const k = big > maxSize * 2 ? (maxSize * 2) / big : 1;
  const bands = await image.readRasters(k < 1 ? {width: Math.round(image.getWidth() * k), height: Math.round(image.getHeight() * k), resampleMethod: 'nearest'} : {});
  const keys = (first.getGeoKeys ? first.getGeoKeys() : first.geoKeys) || {};
  const epsg = keys.ProjectedCSTypeGeoKey;
  return {bands, nodata: first.getGDALNoData(), width: first.getWidth(), height: first.getHeight(), samples: first.getSamplesPerPixel(),
    epsg: epsg || null, bbox: first.getBoundingBox(), resolution: Math.abs(first.getResolution()[0])};
}

/* ---- kepler.gl 用の書き出し（labcog:// を使う背景地図のスタイル） ---- */

const WORLD = 20037508.342789244;
const lonOf = x => (x / WORLD) * 180;
const latOf = y => (Math.atan(Math.exp((y / WORLD) * Math.PI)) * 360) / Math.PI - 90;

/**
 * info: readOverview の結果（epsg、bbox、resolution）
 * url: GeoTIFF の公開 URL、spec: 塗り方、opacity: 不透明度、smooth: 補間、base: 淡色地図を下に敷くか
 */
export function keplerStyle({info, url, spec, opacity = 1, smooth = false, base = false, name}) {
  const [x0, y0, x1, y1] = info.bbox;
  const bounds = [lonOf(x0), latOf(y0), lonOf(x1), latOf(y1)].map(v => Math.round(v * 1e5) / 1e5);
  // データの解像度より細かくなるズームまでタイルを作り、それより先は拡大して見せる
  const maxzoom = Math.min(18, Math.max(1, Math.ceil(Math.log2((WORLD * 2) / 256 / info.resolution))));
  const tiles = `labcog://{z}/{x}/{y}/${encodeURIComponent(url)}#${encodeURIComponent(JSON.stringify(spec))}`;
  const sources = {data: {type: 'raster', tiles: [tiles], tileSize: 256, maxzoom, bounds}};
  const layers = [{id: 'background', type: 'background', paint: {'background-color': '#f2f1ec'}}];
  if (base) {
    sources.pale = {type: 'raster', tiles: [GSI_PALE], tileSize: 256, maxzoom: 18, attribution: GSI_ATTR};
    layers.push({id: 'pale', type: 'raster', source: 'pale'});
  }
  layers.push({id: 'data', type: 'raster', source: 'data', paint: {'raster-opacity': opacity, 'raster-resampling': smooth ? 'linear' : 'nearest'}});
  return {version: 8, name, sources, layers};
}

export const keplerUrl = style => 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(style));

/** kepler.gl 用に書き出せるか。書き出せないときは理由を返す */
export function keplerProblem(info, url) {
  if (!info) return '読み込み中です。';
  if (info.epsg !== 3857) return 'kepler.gl 用に書き出せるのは、Web メルカトル（EPSG:3857）の GeoTIFF だけです。';
  if (!url) return '公開した GeoTIFF の URL を入力してください。';
  // kepler.gl は https で動くので、http の URL は読めない（手元の確認用の localhost だけは通す）
  if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) return 'URL は https:// で始まるものにしてください。';
  return '';
}

/** 確認用ページ（MapLibre 3.6.2）へのリンク */
export function keplerPreviewHref(style, center, zoom) {
  return `kepler/preview-maplibre3.html#${center[0].toFixed(4)}/${center[1].toFixed(4)}/${zoom.toFixed(2)}/${keplerUrl(style)}`;
}
