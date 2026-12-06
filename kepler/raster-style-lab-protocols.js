// ラスター可視化ラボ（https://github.com/n1n9-jp/raster-style-lab）が書き出すスタイルを、
// MapLibre GL JS で描くためのタイル変換。
//
//   gsidem://<標高タイルのURL>
//     地理院の標高タイル（PNG）を、MapLibre が raster-dem として読める Terrarium 形式に変換する。
//   gsirelief://<標高タイルのURL>#stops=<標高>,<色>,<標高>,<色>,...
//     同じ標高タイルを、標高と色の対応にしたがって塗った画像タイルに変換する（段彩）。
//     color-relief レイヤーを持たない MapLibre（5.6 未満）で段彩を描くために使う。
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

function asProtocol(load) {
  return (params, second) => {
    if (typeof second === 'function') {
      // MapLibre 3 系
      const controller = new AbortController();
      load(params.url, controller.signal).then(
        data => second(null, data, null, null),
        error => second(error)
      );
      return {cancel: () => controller.abort()};
    }
    // MapLibre 4 系以降
    return load(params.url, second && second.signal).then(data => ({data}));
  };
}

/**
 * @param maplibregl 背景地図を描いている MapLibre GL JS のモジュール
 */
export function registerRasterStyleLabProtocols(maplibregl) {
  maplibregl.addProtocol('gsidem', asProtocol(demTile));
  maplibregl.addProtocol('gsirelief', asProtocol(reliefTile));
}
