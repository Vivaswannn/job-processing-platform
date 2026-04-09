const POLL_INTERVAL = 3000;

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function set(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function statusBadge(status) {
  return `<span class="badge badge-${status}">${status}</span>`;
}

function timeAgo(dateStr) {
  const secs = Math.floor((Date.now() - new Date(dateStr)) / 1000);
  if (secs < 60)  return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  return `${Math.floor(secs / 3600)}h ago`;
}

async function refresh() {
  try {
    const [metrics, workersData] = await Promise.all([
      fetchJSON('/api/metrics'),
      fetchJSON('/api/workers'),
    ]);

    set('stat-pending',        metrics.queue.pending ?? 0);
    set('stat-processing',     metrics.queue.processing ?? 0);
    set('stat-completed',      metrics.queue.completed ?? 0);
    set('stat-failed',         metrics.queue.failed ?? 0);
    set('stat-completed-hour', metrics.throughput.completed_last_hour ?? 0);
    set('stat-failed-hour',    metrics.throughput.failed_last_hour ?? 0);

    const tbody = document.getElementById('workers-table');
    if (workersData.workers.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="color:#64748b">No workers registered</td></tr>';
    } else {
      tbody.innerHTML = workersData.workers.map(w => `
        <tr>
          <td style="font-family:monospace">${w.id}</td>
          <td>${statusBadge(w.status)}</td>
          <td style="font-family:monospace;font-size:0.75rem">${w.current_job_id ?? '—'}</td>
          <td>${timeAgo(w.last_heartbeat)}</td>
        </tr>
      `).join('');
    }

    set('last-updated', `Last updated: ${new Date().toLocaleTimeString()}`);
  } catch (err) {
    set('last-updated', `Error: ${err.message}`);
  }
}

refresh();
setInterval(refresh, POLL_INTERVAL);
