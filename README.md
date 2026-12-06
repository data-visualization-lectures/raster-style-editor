# ラスター可視化ラボ（raster-style-lab）

GIS のラスターデータの見た目を、つまみを動かしながら決めていくためのツールです。決めた設定は、そのまま動く MapLibre GL JS のコードとして持ち出せます。

## いまできること（標高モード）

- 段彩：配色、色を割り当てる標高の範囲、なめらか／段階に区切る、段階の数、不透明度
- 陰影：計算方式（standard / basic / combined / igor / multidirectional）、光源の方位と高さ、強さ、色
- 立体：3D 地形の表示と高さの強調
- コードの書き出し：レイヤー定義だけ、ページ全体、kepler.gl 用

単バンド（人口メッシュなど）と衛星画像のモードは、これから加えます。

## 使い方

`index.html` を静的サーバーで配信して開きます。ビルドは不要です。

```
python3 -m http.server 8000
```

## データと描画

- 標高：[国土地理院 標高タイル（dem_png）](https://maps.gsi.go.jp/development/ichiran.html)。ブラウザ内で Terrarium 形式へ変換して読み込みます。海と欠測は 0m として扱います。
- 描画：[MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) 6.21.0

## kepler.gl に持ち込む

「コードとして持ち出す」の「kepler.gl 用」は、スタイル全体を 1 つの `data:` URL にして出します。kepler.gl の「地図スタイルを追加」でスタイル URL の欄に貼り付けます。

- kepler.gl 側に `kepler/raster-style-lab-protocols.js` の登録が必要です（`gsidem://` と `gsirelief://`）。
- kepler.gl（dataviz.jp 版）の MapLibre は 3.6.2 で `color-relief` を持たないため、段彩はタイル変換の中で色を塗り、画像レイヤーとして渡します。陰影は standard のみ、立体は対象外です。
- `kepler/preview-maplibre3.html` は、同じ MapLibre 3.6.2 での見え方を確かめるページです。
