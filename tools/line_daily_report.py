"""每日臺灣周邊海域水溫速預報 → LINE 官方帳號推播。

讀取儀表板既有資料（data/forecast.json、data/live/latest.json），
產生 Flex Message（含專家研判）後，透過 LINE Messaging API 送出。

環境變數
  LINE_CHANNEL_ACCESS_TOKEN  必填（DRY_RUN 時免）；長效 Channel access token
  LINE_TO                    選填；群組 ID（C 開頭）或使用者 ID。留空則改用 broadcast 推給全部好友
  DRY_RUN=1                  只印出訊息 JSON，不送出
只用標準函式庫。
"""
import datetime as dt
import json
import os
import sys
import uuid
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

BASE = Path(__file__).resolve().parent.parent
TZ = dt.timezone(dt.timedelta(hours=8))
DASH = 'https://petercttseng-ux.github.io/taiwan-sst-dashboard/'
WEEK = '一二三四五六日'

LOW_ALERT, LOW_WATCH, HIGH_ALERT = 16.0, 18.0, 30.0   # 與儀表板門檻一致（16／30°C），18°C 為留意級
DROP_ALERT = 1.0                                       # 3 日內日均降溫幅度（°C）

# 色票（冷→暖）
def tcolor(t):
    stops = [(14, '#1d4ed8'), (18, '#0ea5e9'), (22, '#14b8a6'), (25, '#eab308'), (28, '#f97316'), (30, '#dc2626')]
    for v, c in stops:
        if t <= v:
            return c
    return stops[-1][1]


def status(a):
    if a is None:
        return '—', '#6b7280'
    if a >= 1.5:  return '顯著偏暖', '#dc2626'
    if a >= 0.5:  return '偏暖', '#f97316'
    if a > -0.5:  return '接近常年', '#16a34a'
    if a > -1.5:  return '偏冷', '#0ea5e9'
    return '顯著偏冷', '#1d4ed8'


def last_valid(seq, dates):
    for v, d in zip(reversed(seq), reversed(dates)):
        if v is not None:
            return v, d
    return None, None


def mmdd(iso):
    d = dt.date.fromisoformat(iso)
    return f'{d.month}/{d.day}（{WEEK[d.weekday()]}）'


def load():
    fc = json.loads((BASE / 'data/forecast.json').read_text(encoding='utf-8'))
    live = json.loads((BASE / 'data/live/latest.json').read_text(encoding='utf-8'))
    return fc, live


def analyse(fc, live, today):
    # 預報起點對齊今天（萬一預報檔尚未換日）
    i0 = fc['dates'].index(today) if today in fc['dates'] else 0
    dates = fc['dates'][i0:]
    st = []
    for s in fc['stations']:
        m, lo, hi = s['mean'][i0:], s['low'][i0:], s['high'][i0:]
        st.append(dict(name=s['name'], area=s['area'], mean=m, low=lo, high=hi,
                       d3=round(min(m[1:4]) - m[0], 1) if len(m) >= 4 else 0.0,
                       d7=round(m[-1] - m[0], 1), vmin=min(lo), vmax=max(hi)))

    regions = []
    for r in live['regions']:
        sst, sd = last_valid(r['sst'], live['dates'])
        an, ad = last_valid(r['anom'], live['dates'])
        regions.append(dict(name=r['zh'], sst=sst, anom=an, sst_date=sd, anom_date=ad))

    # ── 專家研判（規則式） ───────────────────────────
    notes = []
    cold = sorted([s for s in st if s['vmin'] <= LOW_ALERT], key=lambda s: s['vmin'])
    watch = sorted([s for s in st if LOW_ALERT < s['vmin'] <= LOW_WATCH], key=lambda s: s['vmin'])
    hot = [s for s in st if s['vmax'] >= HIGH_ALERT]
    jumpy = [s for s in st if max(abs(b - a) for a, b in zip(s['mean'], s['mean'][1:])) >= 1.2]
    drop = sorted([s for s in st if s['d3'] <= -DROP_ALERT and s not in jumpy], key=lambda s: s['d3'])

    if cold:
        notes.append('🥶 低溫警戒：' + '、'.join(f"{s['name']}（最低{s['vmin']:.1f}°C）" for s in cold[:4])
                     + '。水溫≦16°C 易致虱目魚、石斑等熱帶魚種寒害，箱網與魚塭請預先加深水位、設置防風棚並減少投餵。')
    if watch:
        notes.append('⚠️ 低溫留意：' + '、'.join(f"{s['name']}（{s['vmin']:.1f}°C）" for s in watch[:4])
                     + ' 預報低於 18°C，請留意後續冷氣團動態。')
    if drop:
        notes.append('📉 降溫趨勢：' + '、'.join(f"{s['name']} {s['d3']:+.1f}°C" for s in drop[:4])
                     + '（3 日內），研判受東北季風／冷空氣南下影響，近岸養殖宜提早因應。')
    if hot:
        notes.append('🔥 高溫留意：' + '、'.join(f"{s['name']}（{s['vmax']:.1f}°C）" for s in hot[:4])
                     + '，請注意溶氧不足與熱緊迫。')

    warm = [r for r in regions[1:] if r['anom'] is not None and r['anom'] >= 1.5]
    coolr = [r for r in regions[1:] if r['anom'] is not None and r['anom'] <= -1.5]
    if warm:
        notes.append('🌡️ 衛星距平：' + '、'.join(f"{r['name']} {r['anom']:+.1f}°C" for r in warm[:3])
                     + ' 顯著偏暖，魚群分布可能較常年偏北或延後南下。')
    if coolr:
        notes.append('🌡️ 衛星距平：' + '、'.join(f"{r['name']} {r['anom']:+.1f}°C" for r in coolr[:3])
                     + ' 顯著偏冷。')

    # 黑潮與海峽溫差
    east = [s['mean'][0] for s in st if s['area'] == '東部']
    strait = [s['mean'][0] for s in st if s['area'] == '海峽']
    if east and strait:
        gap = sum(east) / len(east) - sum(strait) / len(strait)
        if gap >= 2.5:
            notes.append(f'🌊 東部黑潮海域較臺灣海峽高約 {gap:.1f}°C，冷暖水交會帶（東北角、澎湖北側）為潛在漁場。')

    # 預報波動大（鋒面區）
    if jumpy:
        notes.append('🔎 ' + '、'.join(s['name'] for s in jumpy[:3])
                     + ' 位處水團鋒面，模式預報日間跳動大，請以實測為準。')

    month = dt.date.fromisoformat(today).month
    if month in (12, 1) and any(s['d3'] < -0.3 for s in st if s['area'] == '海峽'):
        notes.append('🐟 烏魚汛期：海峽水溫持續下降，冷鋒過後常見烏魚群南下，西南沿海漁民可把握作業時機。')

    if not notes:
        notes.append('✅ 臺灣周邊海溫穩定，未來一週無明顯異常，適宜正常作業。')
    return dates, st, regions, notes


# ── Flex Message ───────────────────────────────────
def txt(t, **kw):
    d = dict(type='text', text=str(t), size='sm', wrap=True)
    d.update(kw)
    return d


def bubble_overview(today, regions, notes, live):
    rows = []
    for r in regions:
        if r['sst'] is None:
            continue
        lab, col = status(r['anom'])
        rows.append(dict(type='box', layout='horizontal', margin='sm', contents=[
            txt(r['name'], flex=5, size='xs', color='#374151'),
            txt(f"{r['sst']:.1f}°", flex=2, size='xs', align='end', weight='bold', color=tcolor(r['sst'])),
            txt(f"{r['anom']:+.1f}" if r['anom'] is not None else '—', flex=2, size='xs', align='end', color=col),
            txt(lab, flex=3, size='xs', align='end', color=col)]))
    head = dict(type='box', layout='vertical', backgroundColor='#0c4a6e', paddingAll='16px', contents=[
        txt('小阿德報您知', size='xs', color='#bae6fd'),
        txt('臺灣周邊海域水溫速預報', size='lg', weight='bold', color='#ffffff'),
        txt(f'{mmdd(today)} 05:00 發布', size='xs', color='#e0f2fe')])
    body = [
        txt(f"🛰️ 衛星實測（MUR，{live['latest']}）", weight='bold', color='#0c4a6e'),
        dict(type='box', layout='horizontal', margin='md', contents=[
            txt('海域', flex=5, size='xxs', color='#9ca3af'), txt('水溫', flex=2, size='xxs', align='end', color='#9ca3af'),
            txt('距平', flex=2, size='xxs', align='end', color='#9ca3af'), txt('狀態', flex=3, size='xxs', align='end', color='#9ca3af')]),
        dict(type='separator', margin='sm'), *rows,
        dict(type='separator', margin='lg'),
        txt('🧑‍🔬 專家研判', weight='bold', color='#0c4a6e', margin='lg'),
        *[txt(n, size='xs', margin='md', color='#1f2937') for n in notes],
    ]
    return dict(type='bubble', size='giga', header=head,
                body=dict(type='box', layout='vertical', contents=body),
                footer=dict(type='box', layout='vertical', contents=[
                    dict(type='button', style='primary', color='#0369a1', height='sm',
                         action=dict(type='uri', label='開啟海溫儀表板', uri=DASH))]))


def bubble_forecast(dates, st):
    days = [dt.date.fromisoformat(d) for d in dates[:7]]
    hdr = dict(type='box', layout='horizontal', contents=[txt('測點', flex=4, size='xxs', color='#9ca3af')] +
               [txt(f'{d.month}/{d.day}', flex=2, size='xxs', align='center', color='#9ca3af') for d in days[:5]] +
               [txt('7日', flex=2, size='xxs', align='end', color='#9ca3af')])
    rows = [hdr, dict(type='separator', margin='sm')]
    for s in st:
        cells = [txt(s['name'].split('（')[0], flex=4, size='xxs', color='#374151')]
        for v in s['mean'][:5]:
            cells.append(txt(f'{v:.1f}', flex=2, size='xxs', align='center', weight='bold', color=tcolor(v)))
        arrow = '▲' if s['d7'] >= 0.3 else '▼' if s['d7'] <= -0.3 else '－'
        acol = '#dc2626' if s['d7'] >= 0.3 else '#1d4ed8' if s['d7'] <= -0.3 else '#6b7280'
        cells.append(txt(f"{arrow}{abs(s['d7']):.1f}", flex=2, size='xxs', align='end', color=acol))
        rows.append(dict(type='box', layout='horizontal', margin='sm', contents=cells))
    head = dict(type='box', layout='vertical', backgroundColor='#155e75', paddingAll='16px', contents=[
        txt('七日海溫預報（日均 °C）', size='md', weight='bold', color='#ffffff'),
        txt('Open-Meteo Marine（Météo-France）｜7日＝首末日差', size='xxs', color='#cffafe')])
    return dict(type='bubble', size='giga', header=head,
                body=dict(type='box', layout='vertical', contents=rows),
                footer=dict(type='box', layout='vertical', contents=[
                    txt('農業部水產試驗所 AI 應用小組｜視覺化參考，非官方發布資料', size='xxs', color='#9ca3af', align='center')]))


def build_messages(today):
    fc, live = load()
    dates, st, regions, notes = analyse(fc, live, today)
    flex = dict(type='flex', altText=f'{mmdd(today)} 臺灣周邊海域水溫速預報',
                contents=dict(type='carousel', contents=[bubble_overview(today, regions, notes, live),
                                                         bubble_forecast(dates, st)]))
    return [flex], notes


def send(messages):
    token = os.environ['LINE_CHANNEL_ACCESS_TOKEN'].strip()
    to = os.environ.get('LINE_TO', '').strip()
    url = 'https://api.line.me/v2/bot/message/' + ('push' if to else 'broadcast')
    body = dict(messages=messages, **({'to': to} if to else {}))
    req = Request(url, data=json.dumps(body, ensure_ascii=False).encode(), method='POST', headers={
        'Content-Type': 'application/json', 'Authorization': f'Bearer {token}',
        'X-Line-Retry-Key': str(uuid.uuid4())})
    try:
        with urlopen(req, timeout=30) as r:
            print('LINE OK', r.status, url.rsplit('/', 1)[-1])
    except HTTPError as e:
        print('LINE 錯誤', e.code, e.read().decode(errors='replace'), file=sys.stderr)
        raise


def main():
    today = dt.datetime.now(TZ).date().isoformat()
    msgs, notes = build_messages(today)
    if os.environ.get('DRY_RUN'):
        print(json.dumps(msgs, ensure_ascii=False, indent=1))
        print('\n'.join(notes), file=sys.stderr)
        return
    send(msgs)


if __name__ == '__main__':
    main()
