# ラスター・データ・エディタ（raster-style-editor）

GIS のラスターデータの見た目を、つまみを動かしながら決めていくためのツールです。決めた設定は、そのまま動く MapLibre GL JS のコードとして持ち出せます。

## できること

題材ごとに3つのページがあります。

- **標高**（`index.html`、MapLibre GL JS）：段彩、陰影、立体。書き出しはレイヤー定義、ページ全体、kepler.gl 用
- **単バンド**（`single-band.html`、OpenLayers）：人口密度を題材に、値の分布、色を割り当てる範囲、目盛りの取り方（線形・平方根・対数）、配色、階級の区切り方（等間隔・分位数・自然分類・等比）、補間の有無。手元の GeoTIFF も開けます（1番目のバンドを使用。ファイルはブラウザの中だけで読みます）
- **衛星画像**（`imagery.html`、OpenLayers）：Sentinel-2 を題材に、バンドの組み合わせ、明るさの範囲とガンマ、2バンドの指数（NDVI など）と配色。手元の複数バンドの GeoTIFF も開けます

単バンドと衛星画像の書き出しは、スタイル定義とページ全体（OpenLayers）と、kepler.gl 用です。

## 識別子

データ可視化の道具箱（dataviz.jp）の **viz スコープ** のサブスク利用者向けです。

- `appName`: `raster-style-editor`
- `scope`: `viz`
- `projectBackend`: `none`（プロジェクト保存・シェアなし）
- 本番 URL: `https://raster-style-editor.dataviz.jp/`
- 紹介ページ: `https://www.dataviz.jp/raster-style-editor/`
- Git: `https://github.com/data-visualization-lectures/raster-style-editor.git`（`main`）

## 認証と計測

3つのページ（`index.html`、`single-band.html`、`imagery.html`）の `<head>` で、共通の `supabase.v1.js` と `dataviz-auth-client.v1.js` をこの順に読みます。`window.DATAVIZ_HEADER_CONFIG = { requiredScope: 'viz' }` で viz スコープを要求します。

- 共通ヘッダー（`<dataviz-header>`）は高さ 48px の固定表示です。`lab.css` の `body{padding-top:48px}` で重なりを避けています。
- GA4 は `dataviz-auth-client` が `*.dataviz.jp` 上で自動で読み込みます（測定 ID `G-7NYMBRBRWZ`）。ページに gtag を書き足しません。
- `kepler/preview-maplibre3.html` は見え方を確かめるための補助ページで、認証は入れていません。

## ローカル確認

ビルドは不要です。静的サーバーで配信して開きます。

```
python3 -m http.server 8000
```

- `http://localhost:8000/?auth_debug`（未ログインでもリダイレクトされないよう、必ず `?auth_debug` を付けます）
- `python3 -m http.server` は Range リクエストに対応していないため、衛星画像のサンプル（Cloud Optimized GeoTIFF の部分読み）は読み込みに失敗します。確かめるときは Range に対応したサーバー（例: `npx http-server`）を使います。

## デプロイ

GitHub Pages（`main` ブランチのルート）で配信しています。カスタムドメインはリポジトリ直下の `CNAME`（`raster-style-editor.dataviz.jp`）です。`main` に push すると反映されます。

DNS は Squarespace の `dataviz.jp` のカスタムレコードで、ホスト `raster-style-editor` の CNAME を `data-visualization-lectures.github.io` に向けています。

## ブランチ

README に別の指定がないため `main` を使います。

## データと描画

- 標高：[国土地理院 標高タイル（dem_png）](https://maps.gsi.go.jp/development/ichiran.html)。ブラウザ内で Terrarium 形式へ変換して読み込みます。海と欠測は 0m として扱います。
- 人口密度（`data/japan-population-density-census2020.tif`）：[政府統計の総合窓口（e-Stat）](https://www.e-stat.go.jp/gis)の「令和2年国勢調査」3次メッシュ（約1km）の人口（総務省統計局）を加工して作成。メッシュの人口を面積で割って人/km² にし、Web メルカトルの 500m 格子に最近傍で置き直したもの。人口の記録がないメッシュは値なし。元の表の人口の合計は 126,146,099 人で、2020年国勢調査の総人口と一致します。
- 衛星画像（`data/fuji-sentinel2-2026-04-11.tif`）：Copernicus Sentinel-2 L2A（2026-04-11、タイル 54STE）の B02・B03・B04・B08・B11・B12 を、富士山周辺で切り出して 25m 格子（地上で約 20m）に直したもの。値は反射率 × 10000。[Sentinel-2 Cloud-Optimized GeoTIFFs](https://registry.opendata.aws/sentinel-2-l2a-cogs/) から取得。Contains modified Copernicus Sentinel data 2026.
- 描画：[MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) 6.21.0、[OpenLayers](https://openlayers.org/) 10.11.0（GeoTIFF の読み込みに geotiff.js 3.0.5）

データの作り方は `tools/prepare-census-mesh.py`（人口密度）と `tools/prepare-data.py`（衛星画像）にあります。

## kepler.gl に持ち込む

「コードとして持ち出す」の「kepler.gl 用」は、スタイル全体を 1 つの `data:` URL にして出します。kepler.gl の「地図スタイルを追加」でスタイル URL の欄に貼り付けます。

- kepler.gl 側に `kepler/raster-style-lab-protocols.js` の登録が必要です（`gsidem://`、`gsirelief://`、`labcog://`）。`labcog://` には geotiff.js を渡します。
- kepler.gl（dataviz.jp 版）の MapLibre は 3.6.2 で `color-relief` を持たないため、段彩はタイル変換の中で色を塗り、画像レイヤーとして渡します。陰影は standard のみ、立体は対象外です。
- `kepler/preview-maplibre3.html` は、同じ MapLibre 3.6.2 での見え方を確かめるページです。
- 単バンドと衛星画像の「kepler.gl 用」は `labcog://` を使います。Web メルカトル（EPSG:3857）の Cloud Optimized GeoTIFF を、kepler.gl からタイルの範囲ごとに直接読みます。GeoTIFF は https で、ほかのサイトから読める設定（CORS）で公開されている必要があります。手元のファイルを使うときは、公開した URL を入力します。
