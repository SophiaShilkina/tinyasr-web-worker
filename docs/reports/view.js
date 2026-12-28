const $ = id => document.getElementById(id)
const fmt = n => n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('ru-RU', {maximumFractionDigits: 3})
const time = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const colors = ['#305aba', '#007e68', '#ae4a22', '#7440b3', '#aa2e64', '#70611c', '#13688a']
const groups = {
    full: ['Длинные прогоны', 'Время от начала подачи, шаг 1 с. Очередь включает блок в работе. Пунктир отмечает 2 с. Задержка подтверждения показана по времени конца каждого слова.'],
    trace: ['Трассировки', 'По оси X — конец блока аудио. Очередь измерена перед зачётом ответа. После остановки источника новые блоки не поступают.'],
    realtime: ['Проверка лимита', 'Стенд остановился при первом превышении 2 с. Сохранились итоговые значения. Длина столбца показывает пик очереди в секундах.'],
    buffer: ['Буфер', 'Ускоренная подача тишины. Отсчёты буфера переведены в секунды аудио. Для original нет измерений длины буфера.'],
    browser: ['Браузер', 'Столбцы показывают длительность первой инициализации в мс. В таблице приведены оба варианта загрузки.'],
    silence: ['Тишина', 'Ускоренная подача с ожиданием ответов. Длина столбца показывает самый медленный ответ в мс.']
}
const names = {
    queue: 'Очередь, с',
    min: 'Минимум очереди, с',
    max: 'Пик очереди, с',
    over: 'Время выше 2 с за секунду, с',
    lag: 'Задержка блока, с',
    push: 'Самый долгий вызов за секунду, с',
    wasm: 'Память WASM, МиБ',
    words: 'Подтверждение слова, с',
    buffer: 'Удержано аудио, с'
}
groups.all = ['Все замеры очереди', 'Пик очереди в секундах. Сопоставляйте длительность и условия в таблице. Короткие тесты с остановкой при превышении лимита не показывают поведение за 15 минут.']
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
    seconds: 'Звук, с',
    mean: 'Среднее, с',
    p95q: 'P95, с',
    peak: 'Пик, с',
    over: 'Выше 2 с, %',
    recovery: 'Возвраты к 0',
    commit: 'Слова P50, мс',
    commit95: 'Слова P95, мс',
    last: 'Остаток, с',
    close: 'Закрытие, мс',
    p95: 'Блок P95, мс',
    words: 'Слов',
    init1: 'Загрузка 1, мс',
    init2: 'Загрузка 2, мс',
    passed: 'Результат',
    trip: 'Максимум, мс',
    mem: 'В конце, МиБ',
    retained: 'Буфер в конце, с'
}
for (const [i, r] of runs.entries()) {
    r.color = colors[runs.slice(0, i).filter(v => v.kind === r.kind).length % colors.length]
    r.title = r.label.replace('-realtime-profile-1.0.0-f0ef66ecbd21', '').replace('1.0.0-', '')
    r.mem = r.series.wasm?.at(-1)?.[1];
    r.retained = r.series.buffer?.at(-1)?.[1]
    ;[r.init1, r.init2] = r.init || []
}
let kind, list, active
$('count').textContent = 'Прогонов · ' + runs.length

function route() {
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
    $('metric').replaceChildren(...keys.map(k => new Option(kind === 'full' && k === 'queue' ? 'Средняя очередь, с' : kind === 'full' && k === 'lag' ? 'Максимальная задержка блока, с' : names[k], k)))
    $('options').hidden = !keys.length
    $('range').replaceChildren(new Option('Весь тест', '-1'))
    if (kind === 'full') for (let t = 0; t < Math.max(...list.map(r => r.seconds)); t += 300) $('range').add(new Option(time(t) + ' – ' + time(Math.min(t + 300, Math.max(...list.map(r => r.seconds)))), t))
    $('range').hidden = $('range').length === 1
    draw()
}

function draw() {
    const key = $('metric').value, plot = $('plot')
    plot.setAttribute('viewBox', '0 0 1040 340')
    active = Array.from($('legend').querySelectorAll('input:checked'), v => list[v.value])
    $('grid').innerHTML = '<tr><th>Прогон</th>' + fields[kind].map(k => '<th>' + cols[k] + '</th>').join('') + '</tr>' + active.map(r => '<tr><td><a href="#' + r.id + '">' + esc(r.title) + '</a></td>' + fields[kind].map(k => '<td>' + (k === 'passed' ? (r.passed ? 'Пройден' : 'Ошибка') : fmt(r[k])) + '</td>').join('') + '</tr>').join('')
    $('info').innerHTML = active.map(r => '<details ' + (list.length === 1 ? 'open' : '') + '><summary>' + esc(r.title) + '</summary>' + esc([r.started, r.build, r.cpu, r.browser, r.low != null ? 'low_cpu=' + r.low : '', r.profile ? 'Профилирование' : '', r.kind === 'full' ? 'Выше 2 / 5 / 10 с за весь тест, секунд — ' + r.overSec.slice(0, 3).map(fmt).join(' / ') : ''].filter(Boolean).join(' · ')) + '</details>').join('')
    plot.onpointermove = plot.onkeydown = null
    const show = active.filter(r => !key || r.series[key]?.length)
    plot.innerHTML = ''
    if (!show.length) {
        $('tip').textContent = 'Выберите прогон с данными для этой метрики.';
        return
    }
    if (!key) {
        const values = show.map(r => r.peak ?? r.trip ?? r.init1), max = Math.max(...values, 1)
        plot.setAttribute('viewBox', '0 0 1040 ' + (30 + show.length * 36))
        plot.innerHTML = show.map((r, i) => {
            const y = 15 + i * 36, w = 550 * values[i] / max
            return '<text x="8" y="' + (y + 19) + '">' + esc(r.title) + '</text><rect x="375" y="' + y + '" width="' + w + '" height="26" fill="' + r.color + '"/><text x="' + (383 + w) + '" y="' + (y + 19) + '">' + fmt(values[i]) + '</text>'
        }).join('')
        $('tip').textContent = groups[kind][0] + ' · ' + show.length + ' прогонов';
        return
    }
    const start = Math.max(0, +$('range').value),
        end = Math.min(+$('range').value < 0 ? Infinity : start + 300, Math.max(...list.map(r => r.seconds || r.series[key]?.at(-1)?.[0] || 0)))
    const lines = show.map(r => [r, r.series[key].filter(([t]) => t >= start && (t < end || kind !== 'full' && t === end))]).filter(([, a]) => a.length)
    if (!lines.length) {
        $('tip').textContent = 'Нет замеров в этом интервале.';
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
        h += '<text x="' + x(t) + '" y="324" text-anchor="middle">' + (kind === 'trace' ? fmt(t) + ' с' : time(t)) + '</text>'
    }
    for (const [r, a] of lines) h += '<polyline stroke="' + r.color + '" fill="none" stroke-width="1.8" opacity=".87" points="' + a.map(([t, v]) => x(t) + ',' + y(v)).join(' ') + '"/>'
    if (limit) h += '<path stroke="#c34e30" stroke-dasharray="6 4" stroke-width="2" d="M72 ' + y(2) + 'H1002"/>'
    plot.innerHTML = h + '<path id="cursor" stroke="#273d47" d=""/>'
    $('tip').textContent = 'Наведите на график или используйте стрелки ← →.'
    let t = start

    function point(v) {
        t = Math.min(end, Math.max(start, v))
        $('cursor').setAttribute('d', 'M' + x(t) + ' 30V290')
        $('tip').textContent = lines.map(([r, a]) => {
            const p = a.reduce((b, c) => Math.abs(t - c[0]) < Math.abs(t - b[0]) ? c : b)
            return r.title + ' · ' + (t > a.at(-1)[0] + 1 ? '—' : fmt(p[0]) + ' с → ' + fmt(p[1]) + (key === 'wasm' ? ' МиБ' : ' с'))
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
