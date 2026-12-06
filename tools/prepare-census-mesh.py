"""2020年国勢調査の3次メッシュ（約1km）人口から、人口密度の GeoTIFF を作る。

入力: このスクリプトと同じフォルダの estat/ に、e-Stat「地図で見る統計（統計GIS）」の
  国勢調査 2020年 3次メッシュ「人口等基本集計に関する事項」（statsId = T001140）を
  1次メッシュごとに落とした zip を置く。
  https://www.e-stat.go.jp/gis/statmap-search/data?statsId=T001140&code=<1次メッシュ>&downloadType=2

出力: ../data/japan-population-density-census2020.tif
  値は 人/km²（メッシュの人口 ÷ メッシュの面積）。人口の記録がないメッシュは値なし。
  Web メルカトルの 500m 格子に、最近傍で置き直している（メッシュの値をそのまま保つ）。

必要なもの: rasterio, numpy
"""
import csv, glob, io, math, os, zipfile
import numpy as np, rasterio
from rasterio.shutil import copy as rcopy
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling, transform_bounds

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'japan-population-density-census2020.tif')

pop = {}
for fn in sorted(glob.glob(os.path.join(HERE, 'estat', '*.zip'))):
    z = zipfile.ZipFile(fn)
    raw = z.read(z.namelist()[0])
    try:
        txt = raw.decode('cp932')
    except UnicodeDecodeError:
        txt = raw.decode('utf-8-sig')
    for r in list(csv.reader(io.StringIO(txt)))[2:]:
        if r and r[0]:
            pop[r[0]] = int(r[4]) if r[4] not in ('*', '-', '') else 0
total = sum(pop.values())
print('meshes', len(pop), 'total population', total)
assert total == 126146099, '2020年国勢調査の総人口と一致しない'

# 緯度経度の格子（緯度 30 秒、経度 45 秒）に並べる
S, N, W, E = 20.0, 46.0, 122.0, 154.0
dlat, dlon = 1 / 120, 1 / 80
H, Wd = round((N - S) / dlat), round((E - W) / dlon)
grid = np.full((H, Wd), np.nan, 'float32')
R = 6371.0088
for code, p in pop.items():
    lat = int(code[0:2]) / 1.5 + int(code[4]) * 5 / 60 + int(code[6]) * dlat
    lon = 100 + int(code[2:4]) + int(code[5]) * 7.5 / 60 + int(code[7]) * dlon
    row = H - 1 - round((lat - S) / dlat)
    col = round((lon - W) / dlon)
    area = (R * math.radians(dlat)) * (R * math.radians(dlon) * math.cos(math.radians(lat + dlat / 2)))
    grid[row, col] = p / area
print('density percentiles', np.nanpercentile(grid, [50, 90, 99, 99.9]), 'max', np.nanmax(grid))

src_tr = from_origin(W, N, dlon, dlat)
w, s, e, n = transform_bounds('EPSG:4326', 'EPSG:3857', 122.5, 24.0, 149.0, 45.8)
res = 500.0
Wm, Hm = int(math.ceil((e - w) / res)), int(math.ceil((n - s) / res))
dst = np.full((Hm, Wm), np.nan, 'float32')
dst_tr = from_origin(w, n, res, res)
reproject(grid, dst, src_transform=src_tr, src_crs='EPSG:4326', src_nodata=np.nan,
          dst_transform=dst_tr, dst_crs='EPSG:3857', dst_nodata=np.nan, resampling=Resampling.nearest)
dst = np.where(np.isnan(dst), -9999, dst).astype('float32')
tmp = OUT + '.tmp.tif'
with rasterio.open(tmp, 'w', driver='GTiff', height=Hm, width=Wm, count=1, dtype='float32', crs='EPSG:3857',
                   transform=dst_tr, nodata=-9999) as d:
    d.write(dst, 1)
    d.set_band_description(1, 'population density (people per km2), 2020 census, 1km mesh')
# 縮小版も平均せず、実際のメッシュの値を残す（分布を読むときに値が変わらないように）
rcopy(tmp, OUT, driver='COG', compress='DEFLATE', predictor=3, blocksize=256, overview_resampling='nearest', level=9)
os.remove(tmp)
print(OUT, os.path.getsize(OUT) // 1024, 'KB', Wm, Hm)
