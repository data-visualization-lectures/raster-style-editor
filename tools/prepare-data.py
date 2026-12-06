"""衛星画像のサンプルデータを作る。

入力（このスクリプトと同じフォルダに置く）
  stac.json    Earth Search（https://earth-search.aws.element84.com/v1/search）で sentinel-2-l2a を検索した結果。
               S2C_54STE_20260411_0_L2A を含むもの

必要なもの: rasterio, numpy
"""
import json, numpy as np, rasterio, math
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.transform import from_origin
from rasterio.shutil import copy as rcopy
import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data'); os.makedirs(OUT, exist_ok=True)

def write_cog(path, arr, transform, nodata, dtype, descriptions=None, resampling='average'):
    tmp=path+'.tmp.tif'
    prof=dict(driver='GTiff', height=arr.shape[1], width=arr.shape[2], count=arr.shape[0], dtype=dtype, crs='EPSG:3857', transform=transform, nodata=nodata)
    with rasterio.open(tmp,'w',**prof) as d:
        d.write(arr)
        if descriptions:
            for i,t in enumerate(descriptions,1): d.set_band_description(i,t)
    rcopy(tmp, path, driver='COG', compress='DEFLATE', predictor=2 if dtype!='float32' else 3, blocksize=256, overview_resampling=resampling, level=9)
    os.remove(tmp); print(path, os.path.getsize(path)//1024,'KB')

# ---- sentinel-2 ----
feats={f['id']:f for f in json.load(open('stac.json'))['features']}
f=feats['S2C_54STE_20260411_0_L2A']
bbox=(138.46,35.20,138.90,35.55)
w,so,e,n=transform_bounds('EPSG:4326','EPSG:3857',*bbox); res=25.0
W=int((e-w)/res); H=int((n-so)/res); tr=from_origin(w,n,res,res)
names=['blue','green','red','nir','swir16','swir22']
out=np.zeros((6,H,W),'uint16')
for i,k in enumerate(names):
    href=f['assets'][k]['href']; rb=f['assets'][k].get('raster:bands',[{}])[0]
    print(k, href, rb.get('scale'), rb.get('offset'))
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', AWS_NO_SIGN_REQUEST='YES'):
        with rasterio.open(href) as s:
            tmp=np.zeros((H,W),'float32')
            reproject(rasterio.band(s,1), tmp, dst_transform=tr, dst_crs='EPSG:3857', src_nodata=0, dst_nodata=0, resampling=Resampling.bilinear)
    off=rb.get('offset',0) or 0; sc=rb.get('scale',0.0001) or 0.0001
    refl=np.where(tmp==0, 0, np.clip(tmp, 1, 65535))  # earthsearch:boa_offset_applied = True: values are already reflectance x 10000
    out[i]=refl.astype('uint16')
    print('  pct', np.percentile(out[i][out[i]>0],[2,50,98]), 'nodata frac', (out[i]==0).mean())
write_cog(f'{OUT}/fuji-sentinel2-2026-04-11.tif', out, tr, 0, 'uint16', ['B02 blue','B03 green','B04 red','B08 nir','B11 swir16','B12 swir22'])
print(f['properties']['datetime'], f['properties'].get('platform'))
