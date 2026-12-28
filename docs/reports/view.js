const russian = document.documentElement.lang === 'ru'
const tr = (en, ru) => russian ? ru : en
const alternate = document.getElementById('language')
const alternatePage = alternate.getAttribute('href')
const $ = id => document.getElementById(id)
const fmt = n => n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(tr('en-US', 'ru-RU'), {maximumFractionDigits: 3})
const time = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const colors = ['#305aba', '#007e68', '#ae4a22', '#7440b3', '#aa2e64', '#70611c', '#13688a']
const groups = {
    full: [tr('Long runs', 'Длинные прогоны'), tr('Seconds since input started, in one-second intervals. The queue includes the block in flight. The dashed line marks 2 s. Word delays are plotted at word end times.', 'Время от начала подачи, шаг 1 с. Очередь включает блок в работе. Пунктир отмечает 2 с. Задержка подтверждения показана по времени конца каждого слова.')],
    trace: [tr('Traces', 'Трассировки'), tr('The horizontal axis shows the end of each audio block. Queue size is measured before counting the response. No new blocks arrive after input stops.', 'По оси X — конец блока аудио. Очередь измерена перед зачётом ответа. После остановки источника новые блоки не поступают.')],
    realtime: [tr('Threshold checks', 'Проверка лимита'), tr('The harness stopped when the queue first exceeded 2 s. Each bar shows the recorded peak in seconds.', 'Стенд остановился при первом превышении 2 с. Сохранились итоговые значения. Длина столбца показывает пик очереди в секундах.')],
    buffer: [tr('Buffer', 'Буфер'), tr('Accelerated silence test. Sample counts are converted to seconds of audio. The original run has no buffer length measurements.', 'Ускоренная подача тишины. Отсчёты буфера переведены в секунды аудио. Для original нет измерений длины буфера.')],
    browser: [tr('Browser', 'Браузер'), tr('Bars show the first initialization time in ms. The table shows both loading modes.', 'Столбцы показывают длительность первой инициализации в мс. В таблице приведены оба варианта загрузки.')],
    silence: [tr('Silence', 'Тишина'), tr('Accelerated input with response waits. Each bar shows the slowest response in ms.', 'Ускоренная подача с ожиданием ответов. Длина столбца показывает самый медленный ответ в мс.')]
}
const names = {
    queue: tr('Queue, s', 'Очередь, с'),
    min: tr('Minimum queue, s', 'Минимум очереди, с'),
    max: tr('Peak queue, s', 'Пик очереди, с'),
    over: tr('Time above 2 s per second, s', 'Время выше 2 с за секунду, с'),
    lag: tr('Block latency, s', 'Задержка блока, с'),
    push: tr('Longest call per second, s', 'Самый долгий вызов за секунду, с'),
    wasm: tr('WASM memory, MiB', 'Память WASM, МиБ'),
    words: tr('Word confirmation, s', 'Подтверждение слова, с'),
    buffer: tr('Retained audio, s', 'Удержано аудио, с')
}
groups.all = [tr('All queue measurements', 'Все замеры очереди'), tr('Peak queue in seconds. Compare durations and conditions in the table. Short tests that stop at the threshold cannot predict behavior over 15 minutes.', 'Пик очереди в секундах. Сопоставляйте длительность и условия в таблице. Короткие тесты с остановкой при превышении лимита не показывают поведение за 15 минут.')]
const fields = {
    all: ['seconds', 'peak', 'mean', 'p95q', 'p95', 'commit', 'words'],
    full: ['seconds', 'mean', 'p95q', 'peak', 'over', 'recovery', 'commit', 'commit95', 'last', 'close'],
    trace: ['peak', 'p95', 'commit', 'words'],
    realtime: ['seconds', 'peak', 'p95', 'words'],
    browser: ['init1', 'init2', 'passed'],
    silence: ['seconds', 'trip', 'words', 'passed'],
    buffer: ['mem', 'retained']
}
const matches = (r, k) => k === 'all' ? Number.isFinite(r.peak) : r.kind === k
const cols = {
    seconds: tr('Audio, s', 'Звук, с'),
    mean: tr('Mean, s', 'Среднее, с'),
    p95q: tr('P95, s', 'P95, с'),
    peak: tr('Peak, s', 'Пик, с'),
    over: tr('Above 2 s, %', 'Выше 2 с, %'),
    recovery: tr('Returns to zero', 'Возвраты к 0'),
    commit: tr('Word P50, ms', 'Слова P50, мс'),
    commit95: tr('Word P95, ms', 'Слова P95, мс'),
    last: tr('Remaining, s', 'Остаток, с'),
    close: tr('Shutdown, ms', 'Закрытие, мс'),
    p95: tr('Block P95, ms', 'Блок P95, мс'),
    words: tr('Words', 'Слов'),
    init1: tr('Load 1, ms', 'Загрузка 1, мс'),
    init2: tr('Load 2, ms', 'Загрузка 2, мс'),
    passed: tr('Result', 'Результат'),
    trip: tr('Maximum, ms', 'Максимум, мс'),
    mem: tr('Final, MiB', 'В конце, МиБ'),
    retained: tr('Final buffer, s', 'Буфер в конце, с')
}
for (const [i, r] of runs.entries()) {
    r.color = colors[runs.slice(0, i).filter(v => v.kind === r.kind).length % colors.length]
    r.title = r.label.replace(/^С паузами/, tr('With pauses', 'С паузами')).replace(/^Без вставок/, tr('No added pauses', 'Без вставок')).replace('-realtime-profile-1.0.0-f0ef66ecbd21', '').replace('1.0.0-', '')
    r.mem = r.series.wasm?.at(-1)?.[1];
    r.retained = r.series.buffer?.at(-1)?.[1]
    ;[r.init1, r.init2] = r.init || []
}
let kind, list, active
$('count').textContent = tr('Runs · ', 'Прогонов · ') + runs.length

function route() {
    alternate.href = alternatePage + location.hash
    const key = location.hash.slice(1), single = runs.find(r => r.id === key)
    kind = single?.kind || (Object.hasOwn(groups, key) ? key : 'full')
    list = single ? [single] : runs.filter(r => matches(r, kind))
    $('tabs').replaceChildren()
    for (const [k, [title]] of Object.entries(groups)) {
        const b = document.createElement('button');
        b.textContent = title + ' · ' + runs.filter(r => matches(r, k)).length
        b.classList.toggle('active', kind === k);
        b.onclick = () => {
            location.hash = k;
            route()
        };
        $('tabs').append(b)
    }
    $('heading').textContent = single?.title || groups[kind][0]
    $('desc').textContent = groups[kind][1]
    $('legend').innerHTML = list.map((r, i) => '<label style="color:' + r.color + '"><input type="checkbox" checked value="' + i + '">' + esc(r.title) + '</label>').join('')
    const keys = kind === 'all' ? [] : Object.keys(names).filter(k => list.some(r => r.series[k]))
    $('metric').replaceChildren(...keys.map(k => new Option(kind === 'full' && k === 'queue' ? tr('Mean queue, s', 'Средняя очередь, с') : kind === 'full' && k === 'lag' ? tr('Maximum block latency, s', 'Максимальная задержка блока, с') : names[k], k)))
    $('options').hidden = !keys.length
    $('range').replaceChildren(new Option(tr('Entire run', 'Весь тест'), '-1'))
    if (kind === 'full') for (let t = 0; t < Math.max(...list.map(r => r.seconds)); t += 300) $('range').add(new Option(time(t) + ' – ' + time(Math.min(t + 300, Math.max(...list.map(r => r.seconds)))), t))
    $('range').hidden = $('range').length === 1
    draw()
}

function draw() {
    const key = $('metric').value, plot = $('plot')
    plot.setAttribute('viewBox', '0 0 1040 340')
    active = Array.from($('legend').querySelectorAll('input:checked'), v => list[v.value])
    $('grid').innerHTML = tr('<tr><th>Run</th>', '<tr><th>Прогон</th>') + fields[kind].map(k => '<th>' + cols[k] + '</th>').join('') + '</tr>' + active.map(r => '<tr><td><a href="#' + r.id + '">' + esc(r.title) + '</a></td>' + fields[kind].map(k => '<td>' + (k === 'passed' ? (r.passed ? tr('Passed', 'Пройден') : tr('Failed', 'Ошибка')) : fmt(r[k])) + '</td>').join('') + '</tr>').join('')
    $('info').innerHTML = active.map(r => '<details ' + (list.length === 1 ? 'open' : '') + '><summary>' + esc(r.title) + '</summary>' + esc([r.started, r.build, r.cpu, r.browser, r.low != null ? 'low_cpu=' + r.low : '', r.profile ? tr('Profiling', 'Профилирование') : '', r.kind === 'full' ? tr('Seconds above 2 / 5 / 10 s — ', 'Выше 2 / 5 / 10 с за весь тест, секунд — ') + r.overSec.slice(0, 3).map(fmt).join(' / ') : ''].filter(Boolean).join(' · ')) + '</details>').join('')
    plot.onpointermove = plot.onkeydown = null
    const show = active.filter(r => !key || r.series[key]?.length)
    plot.innerHTML = ''
    if (!show.length) {
        $('tip').textContent = tr('Select a run with data for this metric.', 'Выберите прогон с данными для этой метрики.');
        return
    }
    if (!key) {
        const values = show.map(r => r.peak ?? r.trip ?? r.init1), max = Math.max(...values, 1)
        plot.setAttribute('viewBox', '0 0 1040 ' + (30 + show.length * 36))
        plot.innerHTML = show.map((r, i) => {
            const y = 15 + i * 36, w = 550 * values[i] / max
            return '<text x="8" y="' + (y + 19) + '">' + esc(r.title) + '</text><rect x="375" y="' + y + '" width="' + w + '" height="26" fill="' + r.color + '"/><text x="' + (383 + w) + '" y="' + (y + 19) + '">' + fmt(values[i]) + '</text>'
        }).join('')
        $('tip').textContent = groups[kind][0] + ' · ' + show.length + tr(' runs', ' прогонов');
        return
    }
    const start = Math.max(0, +$('range').value),
        end = Math.min(+$('range').value < 0 ? Infinity : start + 300, Math.max(...list.map(r => r.seconds || r.series[key]?.at(-1)?.[0] || 0)))
    const lines = show.map(r => [r, r.series[key].filter(([t]) => t >= start && (t < end || kind !== 'full' && t === end))]).filter(([, a]) => a.length)
    if (!lines.length) {
        $('tip').textContent = tr('No measurements in this interval.', 'Нет замеров в этом интервале.');
        return
    }
    const limit = ['queue', 'min', 'max'].includes(key)
    const top = Math.max(limit ? 3 : 1, ...lines.map(([, a]) => Math.ceil(a.reduce((m, p) => Math.max(m, p[1]), 0))))
    const x = t => 72 + 930 * (t - start) / (end - start), y = v => 290 - 260 * v / top
    let h = ''
    for (let i = 0; i <= 4; i++) {
        const v = i * top / 4;
        h += '<path stroke="#dce4e5" d="M72 ' + y(v) + 'H1002"/><text x="5" y="' + (y(v) + 4) + '">' + fmt(v) + '</text>'
    }
    for (let i = 0; i <= 5; i++) {
        const t = start + i * (end - start) / 5;
        h += '<text x="' + x(t) + '" y="324" text-anchor="middle">' + (kind === 'trace' ? fmt(t) + tr(' s', ' с') : time(t)) + '</text>'
    }
    for (const [r, a] of lines) h += '<polyline stroke="' + r.color + '" fill="none" stroke-width="1.8" opacity=".87" points="' + a.map(([t, v]) => x(t) + ',' + y(v)).join(' ') + '"/>'
    if (limit) h += '<path stroke="#c34e30" stroke-dasharray="6 4" stroke-width="2" d="M72 ' + y(2) + 'H1002"/>'
    plot.innerHTML = h + '<path id="cursor" stroke="#273d47" d=""/>'
    $('tip').textContent = tr('Hover over the chart or use the ← → keys.', 'Наведите на график или используйте стрелки ← →.')
    let t = start

    function point(v) {
        t = Math.min(end, Math.max(start, v))
        $('cursor').setAttribute('d', 'M' + x(t) + ' 30V290')
        $('tip').textContent = lines.map(([r, a]) => {
            const p = a.reduce((b, c) => Math.abs(t - c[0]) < Math.abs(t - b[0]) ? c : b)
            return r.title + ' · ' + (t > a.at(-1)[0] + 1 ? '—' : fmt(p[0]) + tr(' s → ', ' с → ') + fmt(p[1]) + (key === 'wasm' ? tr(' MiB', ' МиБ') : tr(' s', ' с')))
        }).join('   |   ')
    }

    plot.onpointermove = e => point(start + ((e.clientX - plot.getBoundingClientRect().left) * 1040 / plot.clientWidth - 72) * (end - start) / 930)
    plot.onkeydown = e => {
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            point(t + (e.key === 'ArrowLeft' ? -1 : 1) * (kind === 'trace' ? .04 : 1))
        }
    }
}

$('legend').onchange = $('metric').onchange = $('range').onchange = draw
window.onhashchange = route
route()
