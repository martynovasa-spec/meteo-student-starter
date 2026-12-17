async function fetchJSON(url, opts) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.errors?.join('; ') || res.statusText);
    return data;
}

let lastClimate = null;
let targetsDirty = false;
let thresholdsDirty = false;

function renderClimate(d) {
    lastClimate = d;
    document.getElementById('temp').textContent =
        d.current_t != null ? d.current_t.toFixed(1) : '—';
    document.getElementById('hum').textContent =
        d.current_h != null ? d.current_h.toFixed(1) : '—';
    document.getElementById('mode').textContent =
        d.mode === 'auto' ? 'автоматический' : 'ручной';
    for (const [name, info] of Object.entries(d.loads)) {
        const stateEl = document.getElementById('load-' + name);
        if (stateEl) {
            stateEl.textContent = info.on ? 'ВКЛ' : 'ВЫКЛ';
            stateEl.classList.toggle('on', info.on);
        }
    }
    const isAuto = d.mode === 'auto';
    document.getElementById('thresholds-block').hidden = !isAuto;
    document.getElementById('targets-block').hidden = !isAuto;
    document.querySelectorAll('.load-btn').forEach(b => b.hidden = isAuto);
    if (!thresholdsDirty) {
        document.getElementById('tmin').value = d.thresholds.tmin;
        document.getElementById('tmax').value = d.thresholds.tmax;
        document.getElementById('hmin').value = d.thresholds.hmin;
        document.getElementById('hmax').value = d.thresholds.hmax;
    }
    if (!targetsDirty) {
        document.getElementById('target-t').value = d.target_t ?? '';
        document.getElementById('target-h').value = d.target_h ?? '';
    }
}

async function loadClimate() {
    try {
        const d = await fetchJSON('/api/climate');
        renderClimate(d);
    } catch (e) { console.error(e); }
}

['tmin', 'tmax', 'hmin', 'hmax'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => { thresholdsDirty = true; });
});
['target-t', 'target-h'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => { targetsDirty = true; });
});

document.querySelectorAll('.load-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const name = btn.dataset.load;
        if (!lastClimate) return;
        const cur = lastClimate.loads[name]?.on ?? false;
        try {
            await fetchJSON('/api/loads/' + name, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({on: !cur})
            });
            await loadClimate();
        } catch (e) { console.error(e); }
    });
});

document.getElementById('toggle-mode').addEventListener('click', async () => {
    try {
        const cur = await fetchJSON('/api/mode');
        const next = cur.mode === 'auto' ? 'manual' : 'auto';
        await fetchJSON('/api/mode', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({mode: next})
        });
        targetsDirty = false;
        thresholdsDirty = false;
        await loadClimate();
    } catch (e) { alert('Ошибка: ' + e.message); }
});

document.getElementById('thresholds-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = document.getElementById('thresholds-result');
    const payload = {
        tmin: document.getElementById('tmin').value,
        tmax: document.getElementById('tmax').value,
        hmin: document.getElementById('hmin').value,
        hmax: document.getElementById('hmax').value,
    };
    try {
        const d = await fetchJSON('/api/thresholds', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });
        out.textContent = d.message;
        out.style.color = 'green';
        thresholdsDirty = false;
        await loadClimate();
    } catch (err) {
        out.textContent = err.message;
        out.style.color = 'crimson';
    }
});

document.getElementById('targets-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = document.getElementById('targets-result');
    const t = document.getElementById('target-t').value;
    const h = document.getElementById('target-h').value;
    const payload = {};
    if (t !== '') payload.target_t = parseFloat(t);
    if (h !== '') payload.target_h = parseFloat(h);
    try {
        await fetchJSON('/api/target', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });
        out.textContent = 'Цели применены';
        out.style.color = 'green';
        targetsDirty = false;
        await loadClimate();
    } catch (err) {
        out.textContent = err.message;
        out.style.color = 'crimson';
    }
});

// ===== ЧАСТЬ СТУДЕНТА: НАЧАЛО =====

const trainBtn = document.getElementById('train-btn');
const trainStatus = document.getElementById('train-status');
const logsBody = document.getElementById('logs-body');

async function loadLogs() {
    try {
        const logs = await fetchJSON('/api/logs');
        if (!logs || logs.length === 0) {
            logsBody.innerHTML = '<tr><td colspan="6">Записей пока нет</td></tr>';
            return;
        }
        logsBody.innerHTML = '';
        logs.forEach(log => {
            const tr = document.createElement('tr');
            const inertia = log.inertia != null ? Number(log.inertia).toFixed(2) : '—';
            const sil = log.silhouette != null ? Number(log.silhouette).toFixed(4) : '—';
            tr.innerHTML = `
                <td>${log.id}</td>
                <td>${log.timestamp}</td>
                <td>${log.model_version}</td>
                <td class="${log.status === 'success' ? 'status-ok' : 'status-err'}">${log.status}</td>
                <td>${inertia}</td>
                <td>${sil}</td>
            `;
            logsBody.appendChild(tr);
        });
    } catch (e) {
        logsBody.innerHTML = `<tr><td colspan="6">Ошибка загрузки логов: ${e.message}</td></tr>`;
    }
}

trainBtn.addEventListener('click', async () => {
    trainBtn.disabled = true;
    trainStatus.textContent = 'Статус: обучение...';
    trainStatus.style.color = '#555';
    try {
        const res = await fetchJSON('/api/train', { method: 'POST' });
        trainStatus.textContent =
            `Статус: успех! Версия ${res.version}, inertia=${Number(res.inertia).toFixed(2)}, ` +
            `silhouette=${res.silhouette != null ? Number(res.silhouette).toFixed(4) : '—'}, ` +
            `добавлено строк: ${res.added_rows}`;
        trainStatus.style.color = 'green';
    } catch (e) {
        trainStatus.textContent = 'Статус: ошибка — ' + e.message;
        trainStatus.style.color = 'crimson';
    } finally {
        trainBtn.disabled = false;
        await loadLogs();
    }
});

loadLogs();

// ===== ЧАСТЬ СТУДЕНТА: КОНЕЦ =====

loadClimate();
setInterval(loadClimate, 500);
// ФИКС: навешиваем обработчик напрямую, после загрузки
window.addEventListener('load', function () {
    console.log('=== ФИКС ЗАГРУЖЕН ===');
    var btn = document.getElementById('train-btn');
    var st = document.getElementById('train-status');
    if (!btn) { console.error('Кнопка не найдена!'); return; }

    btn.onclick = async function () {
        console.log('=== КНОПКА НАЖАТА ===');
        btn.disabled = true;
        st.textContent = 'Статус: обучение...';
        st.style.color = '#555';
        try {
            const res = await fetchJSON('/api/train', { method: 'POST' });
            st.textContent = 'Статус: успех! Версия ' + res.version +
                ', inertia=' + Number(res.inertia).toFixed(2) +
                ', silhouette=' + (res.silhouette != null ? Number(res.silhouette).toFixed(4) : '—') +
                ', добавлено строк: ' + res.added_rows;
            st.style.color = 'green';
        } catch (e) {
            st.textContent = 'Статус: ошибка — ' + e.message;
            st.style.color = 'crimson';
        } finally {
            btn.disabled = false;
            // обновим таблицу через loadLogs, если она существует
            if (typeof loadLogs === 'function') {
                loadLogs();
            } else {
                // если loadLogs не видна — просто перезагрузим страницу через 1 сек
                setTimeout(() => location.reload(), 1000);
            }
        }
    };
    console.log('=== ОБРАБОТЧИК НАВЕШЕН ===');
});
async function doTrain() {
    const btn = document.getElementById('train-btn');
    const st = document.getElementById('train-status');
    btn.disabled = true;
    st.textContent = 'Статус: обучение...';
    st.style.color = '#555';
    try {
        const res = await fetch('/api/train', { method: 'POST' }).then(r => r.json());
        st.textContent = 'Статус: успех! Версия ' + res.version + ', inertia=' + Number(res.inertia).toFixed(2) + ', silhouette=' + (res.silhouette != null ? Number(res.silhouette).toFixed(4) : '—') + ', добавлено строк: ' + res.added_rows;
        st.style.color = 'green';
    } catch (e) {
        st.textContent = 'Статус: ошибка — ' + e.message;
        st.style.color = 'crimson';
    } finally {
        btn.disabled = false;
        refreshLogs();
    }
}

async function refreshLogs() {
    const body = document.getElementById('logs-body');
    try {
        const logs = await fetch('/api/logs').then(r => r.json());
        body.innerHTML = '';
        if (!logs || logs.length === 0) {
            body.innerHTML = '<tr><td colspan="6">Записей пока нет</td></tr>';
            return;
        }
        logs.forEach(log => {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td>' + log.id + '</td><td>' + log.timestamp + '</td><td>' + log.model_version + '</td><td>' + log.status + '</td><td>' + (log.inertia != null ? Number(log.inertia).toFixed(2) : '—') + '</td><td>' + (log.silhouette != null ? Number(log.silhouette).toFixed(4) : '—') + '</td>';
            body.appendChild(tr);
        });
    } catch (e) {
        body.innerHTML = '<tr><td colspan="6">Ошибка: ' + e.message + '</td></tr>';
    }
}

refreshLogs();