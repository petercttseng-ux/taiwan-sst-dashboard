(() => {
  const metric = document.getElementById('fcMetric');
  const status = document.getElementById('fcStatus');
  const table = document.getElementById('fcTable');
  const summary = document.getElementById('fcSummary');
  let data, failed = false;

  function render() {
    if (!data) return;
    const today = new Date().toLocaleDateString('sv-SE', {timeZone:'Asia/Taipei'});
    const {dates, stations, fetched} = data;
    const start = dates.findIndex(d => d >= today);
    table.replaceChildren();
    summary.textContent = '';
    if (start < 0) {
      status.textContent = '上次預報已到期，等待新資料。';
      return;
    }
    const days = dates.slice(start);
    status.textContent = (failed ? '檢查失敗，保留上次預報。' : '') +
      (start ? '尚未取得新版，僅顯示有效日期。' : '') +
      days[0] + ' 至 ' + days.at(-1) + ' · 資料取得 ' + fetched.slice(0,16).replace('T',' ') + '（臺灣時間）';
    const rows = stations.map(s => ({name:s.name, values:s[metric.value].slice(start)}));
    const all = rows.flatMap(r => r.values);
    const min = Math.min(...all), max = Math.max(...all);
    const ordered = rows.slice().sort((a,b) => a.values[0] - b.values[0]);
    const describe = r => r.name + ' ' + r.values[0].toFixed(1) + ' °C';
    summary.textContent = days[0].slice(5).replace('-','/') + ' ' + metric.selectedOptions[0].text +
      ' · ' + rows.length + ' 個測點中，最低為' + describe(ordered[0]) + '，最高為' + describe(ordered.at(-1)) + '。';
    function heading(row, value, scope) {
      const th = document.createElement('th');
      th.scope = scope;
      th.textContent = value;
      row.append(th);
    }
    const header = table.createTHead().insertRow();
    heading(header, '測點', 'col');
    days.forEach(d => heading(header,d.slice(5).replace('-','/'),'col'));
    if (days.length > 1) heading(header,'首末差','col');
    const body = table.createTBody();
    for (const {name, values} of rows) {
      const row = body.insertRow();
      heading(row,name,'row');
      for (const v of values) {
        const cell = row.insertCell();
        cell.textContent = v.toFixed(1);
        const t = (v-min)/(max-min || 1);
        cell.style.background = t < .5 ? 'rgba(48,139,223,' + (.34-.6*t) + ')' :
          'rgba(255,145,46,' + (.7*t-.31) + ')';
      }
      if (days.length > 1) {
        const delta = values.at(-1)-values[0];
        row.insertCell().textContent = (delta > 0 ? '+' : '') + delta.toFixed(1);
      }
    }
  }

  async function update() {
    try {
      const response = await fetch('data/forecast.json',{cache:'no-cache'});
      if (!response.ok) throw Error(response.status);
      const next = await response.json();
      if (next.dates.length !== 7 || !next.stations.length ||
          next.stations.some(s => ['mean','low','high'].some(k =>
            s[k].length !== 7 || !s[k].every(Number.isFinite)))) throw Error('Invalid forecast');
      if (!data || next.fetched >= data.fetched) data = next;
      failed = false;
    } catch {
      failed = true;
      status.textContent = '暫時無法取得預報，稍後將自動重試。';
    }
    render();
  }
  metric.addEventListener('change',render);
  setInterval(update, 15*60000);
  update();
})();
