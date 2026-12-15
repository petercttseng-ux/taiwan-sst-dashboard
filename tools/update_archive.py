#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
長期分析資料集（analysis.html）每日自動增補。

流程：
  1. 由已提交的 data/sst_cube.png + data/meta.json 重建 out/cube.npz
     （儀表板統計本來就以量化後之值計算，重建結果與原立方等價）。
  2. 讀取水試所網站「衛星水溫影像圖」列表，從詳細頁取得影像網址與資料日期
     （詳細頁內嵌檔名 domain-taiwan_YYYYMMDD…，不需 OCR）。
  3. 只下載資料日期晚於立方最後一日者，以 sst_core.decode 反演後併入。
  4. 執行 tools/build_web.py 重建 data/ 下之儀表板資料（不覆寫 qc.json）。

用法:
    python3 tools/update_archive.py               # 從水試所網站抓取
    python3 tools/update_archive.py --local DIR   # 改用本機 DIR/sst_YYYYMMDD.png（測試用）
    python3 tools/update_archive.py --max-pages 5

結束代碼：0 = 有新增並已重建；3 = 沒有新資料；其他 = 錯誤。
"""
import os, sys, re, json, glob, time, argparse, subprocess, tempfile, urllib.request
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sst_core as C

BASE = os.path.join(HERE, '..')
DATA = os.path.join(BASE, 'data')
OUT = os.path.join(BASE, 'out')
SITE = 'https://www.tfrin.gov.tw/'
LIST = SITE + 'theme_list.php?theme=satellite&sub_theme=&option=112&page=%d'
DETAIL = SITE + 'theme_data.php?theme=satellite&id=%s'
SCALE, NODATA = 0.15, 255
UA = {'User-Agent': 'Mozilla/5.0 (taiwan-sst-dashboard archive updater)'}


def get(url, tries=3):
    for k in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()
        except Exception as e:
            if k == tries - 1:
                raise
            print('  retry %s (%s)' % (url, e)); time.sleep(5 * (k + 1))


def load_cube():
    meta = json.load(open(os.path.join(DATA, 'meta.json'), encoding='utf-8'))
    q = np.asarray(Image.open(os.path.join(DATA, 'sst_cube.png')))
    dates = meta['dates']
    if q.shape[0] != len(dates):
        raise RuntimeError('sst_cube.png rows %d != meta dates %d' % (q.shape[0], len(dates)))
    nlat, nlon = meta['grid']['nlat'], meta['grid']['nlon']
    T = np.where(q == NODATA, np.nan, q.astype(np.float32) * SCALE)
    return {d: T[i].reshape(nlat, nlon) for i, d in enumerate(dates)}


def remote_candidates(after, max_pages):
    """回傳 [(資料日期, 影像網址)]，只含 after 之後者；每個日期取 id 最大（最新上傳）。"""
    best = {}
    for p in range(1, max_pages + 1):
        html = get(LIST % p).decode('utf-8', 'ignore')
        ids = []
        for m in re.findall(r'theme_data\.php\?theme=satellite&(?:amp;)?id=(\d+)', html):
            if m not in ids:
                ids.append(m)
        if not ids:
            break
        oldest = None
        for i in ids:
            h = get(DETAIL % i).decode('utf-8', 'ignore')
            dm = re.search(r'domain-[a-z]+_(\d{4})(\d\d)(\d\d)', h)
            sm = re.search(r'src="/?(files/satellite/%s/[^"]+\.png)"' % i, h)
            if not (dm and sm):
                continue
            d = '-'.join(dm.groups())
            oldest = d if oldest is None or d < oldest else oldest
            if d > after and (d not in best or int(i) > int(best[d][0])):
                best[d] = (i, SITE + sm.group(1))
        print('  page %d: %d entries, oldest data date %s' % (p, len(ids), oldest))
        if oldest is not None and oldest <= after:
            break
    return sorted((d, v[1]) for d, v in best.items())


def local_candidates(folder, after):
    out = []
    for fp in sorted(glob.glob(os.path.join(folder, 'sst_*.png'))):
        m = re.search(r'sst_(\d{4})(\d\d)(\d\d)\.png$', fp)
        if m:
            d = '-'.join(m.groups())
            if d > after:
                out.append((d, fp))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--local')
    ap.add_argument('--max-pages', type=int, default=6)
    a = ap.parse_args()

    cube = load_cube()
    last = max(cube)
    print('archive has %d days, last %s' % (len(cube), last))

    cands = local_candidates(a.local, last) if a.local else remote_candidates(last, a.max_pages)
    if not cands:
        print('no new images after %s' % last); sys.exit(3)

    added = []
    with tempfile.TemporaryDirectory() as tmp:
        for d, src in cands:
            fp = src
            if not a.local:
                fp = os.path.join(tmp, 'sst_%s.png' % d.replace('-', ''))
                open(fp, 'wb').write(get(src))
            try:
                T, info = C.decode(fp)
            except Exception as e:
                print('  !! %s decode failed: %s' % (d, e)); continue
            if info.get('vmax', 35) < 34:
                print('  ** %s decoded with -2~30 palette — check for a production change!' % d)
            cube[d] = T.astype(np.float32)
            added.append(d)
            print('  + %s  valid cells %d' % (d, int(np.isfinite(T).sum())))
    if not added:
        print('nothing decoded'); sys.exit(3)

    os.makedirs(OUT, exist_ok=True)
    cp = os.path.join(OUT, 'cube.npz')
    np.savez_compressed(cp, **cube)
    env = dict(os.environ, CUBE=cp, QCLOG=os.path.join(OUT, 'no-qc-log.jsonl'), OUTDIR=DATA)
    subprocess.run([sys.executable, os.path.join(HERE, 'build_web.py')], check=True, env=env)
    open(os.path.join(OUT, 'added.txt'), 'w').write('%s..%s (%d days)' % (added[0], added[-1], len(added)))
    print('added %d days: %s .. %s' % (len(added), added[0], added[-1]))


if __name__ == '__main__':
    main()
