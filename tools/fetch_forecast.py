"""Seven local days of model SST for the dashboard stations."""
import datetime as dt
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from fetch_live import BASE, SPOTS

TZ = dt.timezone(dt.timedelta(hours=8))
DEST = Path(BASE) / 'data/forecast.json'


def build(rows, today):
    dates = [(today + dt.timedelta(days=i)).isoformat() for i in range(7)]
    times = [f'{day}T{hour:02}:00' for day in dates for hour in range(24)]
    stations = []
    for i, (site, row) in enumerate(zip(SPOTS, rows, strict=True)):
        sid, name, lon, lat, area = site
        hourly = row['hourly']
        values = hourly['sea_surface_temperature']
        if (row.get('location_id', i) != i or row['utc_offset_seconds'] != 28800
                or row['hourly_units']['sea_surface_temperature'] != '°C'
                or hourly['time'] != times or len(values) != len(times)
                or abs(row['latitude'] - lat) > .3 or abs(row['longitude'] - lon) > .3
                or not all(isinstance(v, (int, float)) and -3 <= v <= 45 for v in values)):
            raise ValueError(f'Invalid SST series for {sid}')
        daily = [round(math.fsum(values[j:j+24])/24, 1) for j in range(0, 168, 24)]
        stations.append(dict(id=sid, name=name, area=area, mean=daily,
                             low=[min(values[j:j+24]) for j in range(0,168,24)],
                             high=[max(values[j:j+24]) for j in range(0,168,24)]))
    return dict(dates=dates, stations=stations)


def main():
    query = urlencode(dict(latitude=','.join(str(s[3]) for s in SPOTS),
                           longitude=','.join(str(s[2]) for s in SPOTS),
                           hourly='sea_surface_temperature', forecast_days=7,
                           timezone='Asia/Taipei', cell_selection='sea'))
    with urlopen('https://marine-api.open-meteo.com/v1/marine?' + query, timeout=60) as r:
        rows = json.load(r)
    now = dt.datetime.now(TZ)
    data = build(rows, now.date())
    if DEST.exists():
        old = json.loads(DEST.read_text())
        if old['dates'][0] > data['dates'][0]:
            raise ValueError('Forecast dates regressed')
        if all(old.get(k) == v for k, v in data.items()):
            print('Forecast unchanged')
            return
    data['fetched'] = now.isoformat(timespec='minutes')
    DEST.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    print(len(rows), data['dates'])


if __name__ == '__main__':
    main()
