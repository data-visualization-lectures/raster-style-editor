// ラスター・データ・エディタ（https://github.com/data-visualization-lectures/raster-style-editor）が書き出すスタイルを、
// MapLibre GL JS で描くためのタイル変換。
//
//   gsidem://<標高タイルのURL>
//     地理院の標高タイル（PNG）を、MapLibre が raster-dem として読める Terrarium 形式に変換する。
//   gsirelief://<標高タイルのURL>#stops=<標高>,<色>,<標高>,<色>,...
//     同じ標高タイルを、標高と色の対応にしたがって塗った画像タイルに変換する（段彩）。
//     color-relief レイヤーを持たない MapLibre（5.6 未満）で段彩を描くために使う。
//   labcog://{z}/{x}/{y}/<GeoTIFF の URL（encodeURIComponent 済み）>#<塗り方の JSON（encodeURIComponent 済み）>
//     Web メルカトル（EPSG:3857）の Cloud Optimized GeoTIFF から、そのタイルの範囲だけを読み、
//     塗り方にしたがって色を付けた画像タイルにする（単バンドと衛星画像）。
//     読み込みには geotiff.js を使うので、登録のときに渡す。
//
// MapLibre 3 系（コールバックを受け取る）と 4 系以降（Promise を返す）の両方で動く。

const NODATA = 8388608; // (R, G, B) = (128, 0, 0)
const TILE_SIZE = 256;

async function readElevations(url, signal) {
  const res = await fetch(url, {signal});
  // 海だけの範囲などタイルが存在しない場所は、全面 0m のタイルとして返す
  // （エラーにすると、地図全体の読み込み失敗として扱われるため）
  if (res.status === 404) {
    const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE);
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const image = ctx.createImageData(TILE_SIZE, TILE_SIZE);
    return {canvas, ctx, image, elevations: new Float32Array(TILE_SIZE * TILE_SIZE)};
  }
  if (!res.ok) throw new Error(`elevation tile ${res.status}: ${url}`);
  const bitmap = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none'
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(bitmap, 0, 0);
  const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const d = image.data;
  const elevations = new Float32Array(d.length / 4);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const x = d[i] * 65536 + d[i + 1] * 256 + d[i + 2];
    // 海と欠測（無効値）は 0m として扱う
    elevations[p] = x === NODATA ? 0 : (x < NODATA ? x : x - 16777216) * 0.01;
  }
  return {canvas, ctx, image, elevations};
}

async function toPng({canvas, ctx, image}) {
  ctx.putImageData(image, 0, 0);
  return (await canvas.convertToBlob({type: 'image/png'})).arrayBuffer();
}

async function demTile(url, signal) {
  const tile = await readElevations(url.replace(/^gsidem:\/\//, ''), signal);
  const d = tile.image.data;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const v = tile.elevations[p] + 32768;
    d[i] = Math.floor(v / 256);
    d[i + 1] = Math.floor(v) % 256;
    d[i + 2] = Math.floor((v - Math.floor(v)) * 256);
    d[i + 3] = 255;
  }
  return toPng(tile);
}

function parseStops(text) {
  const parts = text.split(',');
  const stops = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const hex = parts[i + 1];
    stops.push({
      at: Number(parts[i]),
      rgb: [0, 2, 4].map(o => parseInt(hex.slice(o, o + 2), 16))
    });
  }
  return stops;
}

async function reliefTile(url, signal) {
  const [source, fragment = ''] = url.replace(/^gsirelief:\/\//, '').split('#');
  const stops = parseStops(fragment.replace(/^stops=/, ''));
  if (stops.length < 2) throw new Error('gsirelief: stops が2つ以上必要です');
  const tile = await readElevations(source, signal);
  const d = tile.image.data;
  const last = stops.length - 1;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const h = tile.elevations[p];
    let rgb;
    if (h <= stops[0].at) rgb = stops[0].rgb;
    else if (h >= stops[last].at) rgb = stops[last].rgb;
    else {
      let k = 1;
      while (stops[k].at < h) k++;
      const a = stops[k - 1];
      const b = stops[k];
      const t = (h - a.at) / (b.at - a.at || 1);
      rgb = [0, 1, 2].map(c => a.rgb[c] + (b.rgb[c] - a.rgb[c]) * t);
    }
    d[i] = rgb[0];
    d[i + 1] = rgb[1];
    d[i + 2] = rgb[2];
    d[i + 3] = 255;
  }
  return toPng(tile);
}

/* ---- labcog:// ---- */

const WORLD = 20037508.342789244;
// 1タイルで読む画素数の上限（縮小版のない大きな GeoTIFF を丸ごと読まないように）
const MAX_WINDOW = 4e6;
const cogCache = new Map();
const warned = new Set();

function warnOnce(key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[raster-style-lab] ${message}`);
}

// geotiff.js 2 系と 3 系の違いを吸収する
const geoKeysOf = image => (image.getGeoKeys ? image.getGeoKeys() : image.geoKeys) || {};
const subfileTypeOf = image => {
  const d = image.fileDirectory;
  return (d && typeof d.getValue === 'function' ? d.getValue('NewSubfileType') : d && d.NewSubfileType) || 0;
};

/** GeoTIFF を開き、全体と縮小版の大きさ・解像度をまとめる（URL ごとに1回だけ） */
function openCog(GeoTIFF, url) {
  if (!cogCache.has(url)) {
    const job = (async () => {
      // geotiff.js 3 系は既定ではまとめて読まないので、ブロックの大きさを指定する
      const tiff = await GeoTIFF.fromUrl(url, {blockSize: 65536, cacheSize: 100});
      const base = await tiff.getImage(0);
      const epsg = geoKeysOf(base).ProjectedCSTypeGeoKey;
      if (epsg !== 3857) throw new Error(`座標系が Web メルカトル（EPSG:3857）ではありません: ${url}`);
      const [originX, originY] = base.getOrigin();
      const count = await tiff.getImageCount();
      const levels = [];
      for (let i = 0; i < count; i++) {
        const image = i === 0 ? base : await tiff.getImage(i);
        // マスク（NewSubfileType の 4 のビット）は飛ばす
        if (i > 0 && subfileTypeOf(image) & 4) continue;
        const [rx, ry] = image.getResolution(base);
        levels.push({image, width: image.getWidth(), height: image.getHeight(), rx: Math.abs(rx), ry: Math.abs(ry)});
      }
      levels.sort((a, b) => a.rx - b.rx);
      const nodata = base.getGDALNoData();
      return {originX, originY, levels, nodata};
    })();
    // 失敗はしばらく覚えておき、タイルごとに開き直さない
    job.catch(() => setTimeout(() => cogCache.get(url) === job && cogCache.delete(url), 30000));
    cogCache.set(url, job);
  }
  return cogCache.get(url);
}

const hexRgb = h => [0, 2, 4].map(o => parseInt(h.replace('#', '').slice(o, o + 2), 16));

/** 値 → 色 の対応を、関数にする */
function makeRamp(spec) {
  if (spec.step) {
    // [[null, 色], [境目, 色], ...]：境目以上でその色
    const steps = spec.step.map(([at, c]) => ({at: at === null ? -Infinity : at, rgb: hexRgb(c)}));
    return v => {
      let k = 0;
      while (k + 1 < steps.length && v >= steps[k + 1].at) k++;
      return steps[k].rgb;
    };
  }
  const stops = spec.stops.map(([at, c]) => ({at, rgb: hexRgb(c)}));
  const last = stops.length - 1;
  return v => {
    if (v <= stops[0].at) return stops[0].rgb;
    if (v >= stops[last].at) return stops[last].rgb;
    let k = 1;
    while (stops[k].at < v) k++;
    const a = stops[k - 1];
    const b = stops[k];
    const t = (v - a.at) / (b.at - a.at || 1);
    return [a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t, a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t, a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t];
  };
}

function emptyTile() {
  return new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
}

async function rgbaToPng(rgba) {
  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE);
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(rgba, TILE_SIZE, TILE_SIZE), 0, 0);
  return (await canvas.convertToBlob({type: 'image/png'})).arrayBuffer();
}

const abortError = () => new DOMException('Aborted', 'AbortError');

async function cogTile(GeoTIFF, url, signal, retried = false) {
  try {
    return await drawCogTile(GeoTIFF, url, signal);
  } catch (e) {
    if ((signal && signal.aborted) || (e && e.name === 'AbortError')) throw abortError();
    // 隣のタイルの取り消しに巻き込まれて読み込みが失敗することがあるので、1回だけやり直す
    if (!retried) return cogTile(GeoTIFF, url, signal, true);
    // エラーにすると地図全体の読み込み失敗として扱われるので、透明なタイルを返す
    warnOnce(url.replace(/#.*/, '').replace(/^labcog:\/\/\d+\/\d+\/\d+\//, ''), e && e.message);
    return rgbaToPng(emptyTile());
  }
}

async function drawCogTile(GeoTIFF, url, signal) {
  const m = url.match(/^labcog:\/\/(\d+)\/(\d+)\/(\d+)\/([^#]+)#(.+)$/);
  if (!m) throw new Error(`labcog: URL の形が違います: ${url.slice(0, 80)}`);
  const [z, x, y] = [+m[1], +m[2], +m[3]];
  const src = decodeURIComponent(m[4]);
  const spec = JSON.parse(decodeURIComponent(m[5]));
  const out = emptyTile();
  const ramp = spec.kind === 'rgb' ? null : makeRamp(spec);
  const cog = await openCog(GeoTIFF, src);
  if (signal && signal.aborted) throw abortError();

  // タイルの範囲（EPSG:3857）
  const size = (WORLD * 2) / 2 ** z;
  const minX = -WORLD + x * size;
  const maxY = WORLD - y * size;
  const target = size / TILE_SIZE;

  // タイルの1画素より細かい範囲で、いちばん粗い縮小版を使う
  let level = cog.levels[0];
  for (const l of cog.levels) if (l.rx <= target * 1.001) level = l;

  // タイルの範囲を、その縮小版の画素の位置に直す
  const px0 = (minX - cog.originX) / level.rx;
  const py0 = (cog.originY - maxY) / level.ry;
  const step = size / TILE_SIZE / level.rx;
  const stepY = size / TILE_SIZE / level.ry;
  const wx0 = Math.max(0, Math.floor(px0));
  const wy0 = Math.max(0, Math.floor(py0));
  const wx1 = Math.min(level.width, Math.ceil(px0 + step * TILE_SIZE));
  const wy1 = Math.min(level.height, Math.ceil(py0 + stepY * TILE_SIZE));
  if (wx1 <= wx0 || wy1 <= wy0) return rgbaToPng(out);

  const bands = spec.kind === 'rgb' ? spec.bands : spec.kind === 'index' ? [spec.a, spec.b] : [spec.band];
  const samples = [...new Set(bands)].map(n => n - 1);
  if ((wx1 - wx0) * (wy1 - wy0) * samples.length > MAX_WINDOW) {
    warnOnce(`${src}#size`, `縮小版（オーバービュー）がないため、このズームでは表示しません: ${src}`);
    return rgbaToPng(out);
  }
  const read = await level.image.readRasters({window: [wx0, wy0, wx1, wy1], samples, interleave: false, signal});
  if (signal && signal.aborted) throw abortError();
  const ww = wx1 - wx0;
  const arr = n => read[samples.indexOf(n - 1)];
  const nodata = cog.nodata;
  const missing = v => !Number.isFinite(v) || v === nodata;

  for (let j = 0; j < TILE_SIZE; j++) {
    const sy = Math.floor(py0 + (j + 0.5) * stepY);
    if (sy < wy0 || sy >= wy1) continue;
    for (let i = 0; i < TILE_SIZE; i++) {
      const sx = Math.floor(px0 + (i + 0.5) * step);
      if (sx < wx0 || sx >= wx1) continue;
      const k = (sy - wy0) * ww + (sx - wx0);
      const o = (j * TILE_SIZE + i) * 4;
      if (spec.kind === 'rgb') {
        const r = arr(spec.bands[0])[k];
        const g = arr(spec.bands[1])[k];
        const b = arr(spec.bands[2])[k];
        if (missing(r) || missing(g) || missing(b)) continue;
        const ch = v => 255 * Math.pow(Math.min(Math.max((v - spec.lo) / (spec.hi - spec.lo), 0), 1), 1 / spec.gamma);
        out[o] = ch(r);
        out[o + 1] = ch(g);
        out[o + 2] = ch(b);
      } else {
        let v;
        if (spec.kind === 'index') {
          const a = arr(spec.a)[k];
          const b = arr(spec.b)[k];
          if (missing(a) || missing(b) || a + b === 0) continue;
          v = (a - b) / (a + b);
          if (!Number.isFinite(v)) continue;
        } else {
          v = arr(spec.band)[k];
          if (missing(v)) continue;
        }
        const c = ramp(v);
        out[o] = c[0];
        out[o + 1] = c[1];
        out[o + 2] = c[2];
      }
      out[o + 3] = 255;
    }
  }
  return rgbaToPng(out);
}

function asProtocol(load) {
  return (params, second) => {
    if (typeof second === 'function') {
      // MapLibre 3 系
      const controller = new AbortController();
      load(params.url, controller.signal).then(
        data => !controller.signal.aborted && second(null, data, null, null),
        error => !controller.signal.aborted && second(error)
      );
      return {cancel: () => controller.abort()};
    }
    // MapLibre 4 系以降
    return load(params.url, second && second.signal).then(data => ({data}));
  };
}

/**
 * @param maplibregl 背景地図を描いている MapLibre GL JS のモジュール
 * @param GeoTIFF geotiff.js のモジュール（labcog:// を使うときだけ必要）
 */
export function registerRasterStyleLabProtocols(maplibregl, GeoTIFF) {
  maplibregl.addProtocol('gsidem', asProtocol(demTile));
  maplibregl.addProtocol('gsirelief', asProtocol(reliefTile));
  if (GeoTIFF) maplibregl.addProtocol('labcog', asProtocol((url, signal) => cogTile(GeoTIFF, url, signal)));
}
