#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
自動取得最新衛星海面水溫（GHRSST MUR L4 v4.1，NASA JPL），寫入 data/live/。

資料由 NOAA CoastWatch ERDDAP 提供（與水試所每日海溫圖相同之底層產品）：
  - jplMURSST41          analysed_sst  每日 0.01° 融合分析場
  - jplMURSST41anom1day  sstAnom       相對 MUR 2003–2014 氣候值之距平

輸出（僅用標準函式庫，GitHub Actions 每日執行）：
  data/live/latest.json   最近 30 日 0.25° 水溫／距平場、測點時序、各海域統計
  data/live/history.json  各海域逐日平均（0.5° 取樣，保留最近 730 日，增量更新）
  data/live/land.json     0.05° 陸地遮罩（僅首次產生）

用法:  python3 tools/fetch_live.py
"""
import functools, os, sys, json, csv, io, time, datetime as dt
import urllib.request, urllib.error
print = functools.partial(print, flush=True)

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(BASE, 'data', 'live')
ERD = 'https://coastwatch.pfeg.noaa.gov/erddap/griddap/'
LON0, LON1, LAT0, LAT1 = 116.0, 128.0, 18.0, 32.0
FIELD_DAYS, HIST_KEEP, HIST_INIT = 30, 730, 400

REGIONS = [
    ('all', '臺灣周邊全域', [116.0, 128.0, 18.0, 32.0]),
    ('nts', '臺灣海峽北部', [119.0, 121.0, 24.5, 26.0]),
    ('sts', '臺灣海峽南部', [118.5, 120.5, 22.5, 24.5]),
    ('penghu', '澎湖海域', [119.0, 120.0, 23.0, 24.0]),
    ('ne', '東北部海域', [121.5, 123.5, 25.0, 26.5]),
    ('east', '東部海域（黑潮）', [121.5, 123.0, 22.5, 24.5]),
    ('sw', '西南部海域（高屏）', [119.5, 120.5, 21.5, 22.75]),
    ('bashi', '巴士海峽', [120.0, 122.0, 20.0, 21.75]),
    ('nscs', '南海北部（東沙）', [116.0, 119.0, 19.5, 22.0]),
    ('secs', '東海南部', [120.5, 124.0, 26.5, 29.0]),
    ('nwp', '西北太平洋', [123.5, 128.0, 19.0, 25.0]),
]

# 沿岸／漁場代表點（取最近之有效海洋格點）
SPOTS = [
    ('keelung', '基隆外海', 121.85, 25.25, '北部'),
    ('yilan', '宜蘭外海（龜山島）', 122.0, 24.85, '東北'),
    ('hualien', '花蓮外海', 121.75, 24.0, '東部'),
    ('taitung', '臺東外海（成功）', 121.5, 23.1, '東部'),
    ('lanyu', '蘭嶼', 121.75, 22.0, '東部'),
    ('eluanbi', '鵝鑾鼻', 120.75, 21.75, '南部'),
    ('donggang', '東港／小琉球', 120.25, 22.25, '西南'),
    ('kaohsiung', '高雄外海（永安）', 120.0, 22.75, '西南'),
    ('tainan', '臺南外海（北門）', 119.95, 23.25, '西南'),
    ('penghu', '澎湖', 119.5, 23.5, '海峽'),
    ('taichung', '臺中外海', 120.25, 24.25, '海峽'),
    ('hsinchu', '新竹外海', 120.75, 24.9, '海峽'),
    ('matsu', '馬祖', 120.0, 26.25, '離島'),
    ('kinmen', '金門', 118.5, 24.25, '離島'),
    ('dongsha', '東沙島', 116.75, 20.75, '離島'),
    ('diaoyutai', '釣魚臺列嶼', 123.5, 25.75, '離島'),
]


def get(url, tries=4):
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'taiwan-sst-dashboard/2.0'})
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read().decode('utf-8')
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 429):
                raise  # 存取遭拒或限流，留待下一次排程
            body = e.read().decode('utf-8', 'replace')[:300]
            if e.code == 404 and 'nRows = 0' in body or 'no data' in body.lower():
                return ''
            print('  HTTP %s (%d/%d): %s' % (e.code, k + 1, tries, body.strip()[:160]))
        except Exception as e:
            print('  error (%d/%d): %s' % (k + 1, tries, e))
        time.sleep(10 * (k + 1))
    raise RuntimeError('ERDDAP request failed: ' + url)


def last_time(ds):
    """資料集最新日期（YYYY-MM-DD）。"""
    txt = get(ERD + ds + '.csv0?time%5B(last)%5D')
    return txt.strip().splitlines()[-1][:10]


def grid(ds, var, d0, d1, stride, bbox=(LON0, LON1, LAT0, LAT1)):
    """回傳 {date: {(lat, lon): value}}。"""
    lo0, lo1, la0, la1 = bbox
    q = '%s%%5B(%sT09:00:00Z):1:(%sT09:00:00Z)%%5D%%5B(%s):%d:(%s)%%5D%%5B(%s):%d:(%s)%%5D' % (
        var, d0, d1, la0, stride, la1, lo0, stride, lo1)
    txt = get(ERD + ds + '.csv0?' + q)
    out = {}
    for row in csv.reader(io.StringIO(txt)):
        if len(row) < 4:
            continue
        d = row[0][:10]
        v = row[3]
        val = None if v in ('NaN', '') else float(v)
        out.setdefault(d, {})[(round(float(row[1]), 3), round(float(row[2]), 3))] = val
    return out


def chunked(ds, var, d0, d1, stride, step):
    a = dt.date.fromisoformat(d0)
    b = dt.date.fromisoformat(d1)
    res = {}
    while a <= b:
        e = min(b, a + dt.timedelta(days=step - 1))
        print('  %s %s %s → %s (stride %d)' % (ds, var, a, e, stride))
        res.update(grid(ds, var, a.isoformat(), e.isoformat(), stride))
        a = e + dt.timedelta(days=1)
    return res


def rmean(field, box):
    lo0, lo1, la0, la1 = box
    vs = [v for (la, lo), v in field.items()
          if v is not None and lo0 <= lo <= lo1 and la0 <= la <= la1]
    return round(sum(vs) / len(vs), 3) if vs else None


def r2(v):
    return None if v is None else round(v, 2)


def main():
    os.makedirs(OUT, exist_ok=True)
    t_sst = last_time('jplMURSST41')
    t_anom = last_time('jplMURSST41anom1day')
    print('latest SST %s, anomaly %s' % (t_sst, t_anom))
    end = dt.date.fromisoformat(t_sst)
    dt.date.fromisoformat(t_anom)
    path = os.path.join(OUT, 'latest.json')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            prev = json.load(f)
        if t_sst < prev['latest'] or t_anom < prev['anom_latest']:
            raise ValueError('來源日期倒退，保留原資料')
        if t_sst == prev['latest'] and min(t_sst, t_anom) == prev['anom_latest']:
            print('沒有新日期，略過網格下載')
            return

    # ---------- 1) 最近 30 日 0.25° 場 ----------
    f0 = (end - dt.timedelta(days=FIELD_DAYS - 1)).isoformat()
    sst = chunked('jplMURSST41', 'analysed_sst', f0, t_sst, 25, 15)
    anom = chunked('jplMURSST41anom1day', 'sstAnom', f0, min(t_sst, t_anom), 25, 15)
    dates = sorted(sst)
    nlon = int(round((LON1 - LON0) / 0.25)) + 1
    nlat = int(round((LAT1 - LAT0) / 0.25)) + 1
    lats = [round(LAT1 - 0.25 * i, 3) for i in range(nlat)]          # 北 → 南
    lons = [round(LON0 + 0.25 * j, 3) for j in range(nlon)]

    def pack(f):
        if f is None:
            return None
        return [None if f.get((la, lo)) is None else int(round(f[(la, lo)] * 100))
                for la in lats for lo in lons]

    frames = [dict(date=d, sst=pack(sst[d]), anom=pack(anom.get(d))) for d in dates]

    if len(frames) != FIELD_DAYS or dates[-1] != t_sst or any(
            not any(v is not None for v in fr['sst']) or
            (fr['date'] <= t_anom and not any(v is not None for v in fr['anom'] or []))
            for fr in frames):
        raise ValueError('海溫或距平網格不完整')

    # 測點：最近之有效格點
    lastf = sst[dates[-1]]
    spots = []
    for sid, name, lo, la, area in SPOTS:
        best = None
        for (gla, glo), v in lastf.items():
            if v is None:
                continue
            dd = (gla - la) ** 2 + (glo - lo) ** 2
            if best is None or dd < best[0]:
                best = (dd, gla, glo)
        _, gla, glo = best
        spots.append(dict(id=sid, name=name, area=area, lon=glo, lat=gla,
                          sst=[r2(sst[d].get((gla, glo))) for d in dates],
                          anom=[r2(anom[d].get((gla, glo))) if d in anom else None for d in dates]))

    regions = []
    for rid, zh, box in REGIONS:
        regions.append(dict(id=rid, zh=zh, box=box,
                            sst=[rmean(sst[d], box) for d in dates],
                            anom=[rmean(anom[d], box) if d in anom else None for d in dates]))

    latest = dict(
        generated=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC'),
        source='GHRSST MUR L4 v4.1 (NASA JPL) via NOAA CoastWatch ERDDAP',
        latest=t_sst, anom_latest=min(t_sst, t_anom),
        grid=dict(lon0=LON0, lat1=LAT1, d=0.25, nlon=nlon, nlat=nlat, scale=0.01),
        dates=dates, frames=frames, spots=spots, regions=regions)
    # ---------- 2) 各海域逐日歷史（增量） ----------
    hp = os.path.join(OUT, 'history.json')
    hist = json.load(open(hp, encoding='utf-8')) if os.path.exists(hp) else dict(days={})
    days = hist.get('days', {})
    have = sorted(d for d, v in days.items() if v.get('anom') is not None)
    start = (end - dt.timedelta(days=HIST_INIT - 1)) if not have else \
        dt.date.fromisoformat(have[-1]) + dt.timedelta(days=1)
    start = min(start, end - dt.timedelta(days=3))   # 每次回補近 3 日（距平延遲 1 日）
    if start <= end:
        hs = chunked('jplMURSST41', 'analysed_sst', start.isoformat(), t_sst, 50, 92)
        ha = chunked('jplMURSST41anom1day', 'sstAnom', start.isoformat(), min(t_sst, t_anom), 50, 92)
        if t_sst not in hs or any(d <= t_anom and d not in ha for d in hs):
            raise ValueError('海域歷史資料不完整')
        for d in sorted(hs):
            rec = dict(sst={}, anom=None)
            for rid, _, box in REGIONS:
                rec['sst'][rid] = rmean(hs[d], box)
            if d in ha:
                rec['anom'] = {rid: rmean(ha[d], box) for rid, _, box in REGIONS}
            days[d] = rec
    keep = sorted(days)[-HIST_KEEP:]
    days = {d: days[d] for d in keep}
    hist = dict(generated=latest['generated'], stride=0.5,
                regions=[dict(id=r, zh=z, box=b) for r, z, b in REGIONS], days=days)
    with open(os.path.join(OUT, 'latest.json'), 'w', encoding='utf-8') as f:
        json.dump(latest, f, ensure_ascii=False, separators=(',', ':'))
    print('latest.json: %d frames, last %s' % (len(frames), dates[-1]))

    with open(hp, 'w', encoding='utf-8') as f:
        json.dump(hist, f, ensure_ascii=False, separators=(',', ':'))
    print('history.json: %d days (%s → %s)' % (len(days), keep[0], keep[-1]))

    # ---------- 3) 陸地遮罩（一次性） ----------
    lp = os.path.join(OUT, 'land.json')
    if not os.path.exists(lp):
        m = grid('jplMURSST41', 'analysed_sst', t_sst, t_sst, 5)[t_sst]   # NaN = 陸地
        n_lon = int(round((LON1 - LON0) / 0.05)) + 1
        n_lat = int(round((LAT1 - LAT0) / 0.05)) + 1
        rows = []
        for i in range(n_lat):
            la = round(LAT1 - 0.05 * i, 3)
            rows.append(''.join('1' if m.get((la, round(LON0 + 0.05 * j, 3))) is None else '0'
                                for j in range(n_lon)))
        json.dump(dict(lon0=LON0, lat1=LAT1, d=0.05, nlon=n_lon, nlat=n_lat, rows=rows),
                  open(lp, 'w'), separators=(',', ':'))
        print('land.json written')


if __name__ == '__main__':
    main()
