(function () {
  "use strict";

  const CFG = window.SITE_CONFIG || {};
  const REMOTE_BASE = CFG.remoteDataBaseUrl || "";
  const REFRESH_MS = Number(CFG.refreshIntervalMs || 300000);
  const HISTORY_REFRESH_MS = Number(CFG.historyRefreshIntervalMs || 1800000);
  const THRESH = {
    kospi: { overheat: 130, caution: 120, cooldown: 105 },
    kosdaq: { overheat: 124, caution: 118, cooldown: 106 }
  };
  const VIS = { kospi: true, kosdaq: true };
  const SERIES_IDX = { kospi: 0, kosdaq: 1 };

  const $ = (id) => document.getElementById(id);
  const fmt = (n, d = 2) =>
    n == null || Number.isNaN(Number(n))
      ? "—"
      : Number(n).toLocaleString("ko-KR", {
          minimumFractionDigits: d,
          maximumFractionDigits: d
        });
  const signed = (n, d = 2) => {
    const value = Math.abs(Number(n)) < 0.000001 ? 0 : Number(n);
    return (value > 0 ? "+" : "") + fmt(value, d);
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  let chart;
  let history = [];
  let latest;
  let lastHistorySyncAt = 0;
  let autoRefreshTimer = null;

  function zoneFor(key, value) {
    const t = THRESH[key];
    if (value >= t.overheat) return ["overheat", "과열권"];
    if (value >= t.caution) return ["caution", "과열 경계"];
    if (value <= t.cooldown) return ["cooldown", "과열 해소"];
    return ["normal", "정상"];
  }

  function markerPos(key, value) {
    const t = THRESH[key];
    if (value <= t.cooldown) {
      const floor = t.cooldown - 18;
      return clamp(((value - floor) / (t.cooldown - floor)) * 25, 4, 25);
    }
    if (value < t.caution) {
      return 25 + ((value - t.cooldown) / (t.caution - t.cooldown)) * 25;
    }
    if (value < t.overheat) {
      return 50 + ((value - t.caution) / (t.overheat - t.caution)) * 25;
    }
    const cap = t.overheat + 15;
    return clamp(75 + ((value - t.overheat) / (cap - t.overheat)) * 25, 75, 96);
  }

  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      toast.hidden = true;
    }, 2200);
  }

  function setSyncStatus(message) {
    const el = $("syncStatus");
    if (el) el.textContent = message;
  }

  function formatSyncTime(date) {
    return new Intl.DateTimeFormat("ko-KR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }).format(date);
  }

  function buildShareUrl() {
    const base = (CFG.siteBaseUrl || "").replace(/\/+$/, "");
    const url = base ? `${base}/` : window.location.href;
    const joiner = url.includes("?") ? "&" : "?";
    return `${url}${joiner}utm_source=share&utm_medium=button&utm_campaign=disparity`;
  }

  function wireHeader() {
    const mddTab = $("mddTab");
    const shareBtn = $("shareBtn");

    if (CFG.mddUrl) {
      mddTab.href = CFG.mddUrl;
      mddTab.target = "_blank";
    }
    shareBtn.addEventListener("click", async () => {
      const url = buildShareUrl();
      if (navigator.share) {
        try {
          await navigator.share({ title: document.title, url });
          return;
        } catch (_err) {}
      }
      try {
        await navigator.clipboard.writeText(url);
        showToast("링크를 복사했습니다.");
      } catch (_err) {
        showToast(url);
      }
    });
  }

  function renderSignalStack() {
    const order = ["kospi", "kosdaq"];
    $("signalStack").innerHTML = order
      .map((key) => {
        const item = latest.indices[key];
        const [zoneKey, zoneLabel] = zoneFor(key, item.disparity);
        return `
          <article class="signal-item ${zoneKey}">
            <span class="signal-pill">${item.name}</span>
            <strong class="signal-title">${fmt(item.disparity, 1)}%</strong>
            <p class="signal-copy">${zoneLabel} · 50일선 ${fmt(item.ma50, 2)} 기준</p>
          </article>
        `;
      })
      .join("");
  }

  function renderCards() {
    const order = ["kospi", "kosdaq"];
    $("dualCards").innerHTML = order
      .map((key) => {
        const item = latest.indices[key];
        const [zoneKey, zoneLabel] = zoneFor(key, item.disparity);
        const chg = item.change == null
          ? "—"
          : `${item.change > 0 ? "▲" : item.change < 0 ? "▼" : "—"} ${fmt(Math.abs(item.change), 2)} (${signed(item.change_pct || 0, 2)}%)`;
        const diff = item.prev_disparity == null ? null : +(item.disparity - item.prev_disparity).toFixed(2);

        return `
          <article class="idx-card">
            <div class="idx-head">
              <div>
                <div class="idx-name">
                  <span class="idx-dot ${key}"></span>
                  <span>${item.name}</span>
                </div>
              </div>
              <div class="idx-price">
                ${fmt(item.price, 2)}
                <span class="chg ${item.change > 0 ? "up" : item.change < 0 ? "down" : ""}">${chg}</span>
              </div>
            </div>

            <div class="dd-big ${zoneKey}">
              ${fmt(item.disparity, 1)}<span class="pct">%</span>
            </div>

            <div class="zone-badge ${zoneKey}">
              ${zoneLabel}
            </div>

            <div class="idx-stats">
              <div class="stat-chip">
                <span class="k">50일 이동평균</span>
                <span class="v">${fmt(item.ma50, 2)}</span>
              </div>
              <div class="stat-chip">
                <span class="k">직전 대비</span>
                <span class="v">${diff == null ? "—" : `${signed(diff, 2)}p`}</span>
              </div>
              <div class="stat-chip">
                <span class="k">52주 고점 대비</span>
                <span class="v">${fmt(item.dd52, 2)}%</span>
              </div>
              <div class="stat-chip">
                <span class="k">상태 라벨</span>
                <span class="v">${item.zone_label || "—"}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderGauge() {
    [
      ["kospi", "mkKospi", "mkKospiV"],
      ["kosdaq", "mkKosdaq", "mkKosdaqV"]
    ].forEach(([key, markerId, valueId]) => {
      const item = latest.indices[key];
      const marker = $(markerId);
      marker.style.left = `${markerPos(key, item.disparity)}%`;
      marker.hidden = false;
      $(valueId).textContent = `${fmt(item.disparity, 1)}%`;
    });
  }

  function renderAll() {
    $("updatedAt").textContent = `${latest.date} ${latest.time} 기준`;
    $("dataNote").textContent = latest.note || "정규장 기준 업데이트";
    renderSignalStack();
    renderCards();
    renderGauge();
    buildChart(getSelectedRange());
    renderTable();
  }

  function sliceHistory(days) {
    return days ? history.slice(-days) : history;
  }

  function buildChart(days) {
    const series = sliceHistory(days).filter((row) => row.kospi_disp != null && row.kosdaq_disp != null);
    const labels = series.map((row) => row.date);

    if (chart) {
      chart.destroy();
    }

    chart = new Chart($("dispChart"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "코스피",
            data: series.map((row) => row.kospi_disp),
            borderColor: css("--kospi"),
            backgroundColor: "transparent",
            pointRadius: 0,
            borderWidth: 2.1,
            tension: 0.18,
            hidden: !VIS.kospi
          },
          {
            label: "코스닥",
            data: series.map((row) => row.kosdaq_disp),
            borderColor: css("--kosdaq"),
            backgroundColor: "transparent",
            pointRadius: 0,
            borderWidth: 2.1,
            tension: 0.18,
            hidden: !VIS.kosdaq
          },
          {
            label: "과열 기준",
            data: labels.map(() => THRESH.kospi.overheat),
            borderColor: css("--overheat"),
            pointRadius: 0,
            borderDash: [6, 6],
            borderWidth: 1.3
          },
          {
            label: "해소 기준",
            data: labels.map(() => THRESH.kospi.cooldown),
            borderColor: css("--cooldown"),
            pointRadius: 0,
            borderDash: [6, 6],
            borderWidth: 1.3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#2a1c11",
            padding: 12,
            titleColor: "#fff8f0",
            bodyColor: "#fff8f0",
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${fmt(ctx.parsed.y, 2)}`
            }
          },
          zoom: {
            pan: { enabled: true, mode: "x" },
            zoom: {
              wheel: { enabled: true },
              pinch: { enabled: true },
              mode: "x"
            }
          }
        },
        scales: {
          x: {
            ticks: { color: css("--muted"), maxTicksLimit: 7 },
            grid: { color: "rgba(53, 39, 25, 0.08)" }
          },
          y: {
            position: "right",
            ticks: {
              color: css("--muted"),
              callback: (value) => `${value}`
            },
            grid: { color: "rgba(53, 39, 25, 0.08)" }
          }
        }
      }
    });

    $("dispChart").ondblclick = () => chart.resetZoom();
  }

  function getSelectedRange() {
    const active = $("rangeBtns").querySelector("button.on");
    return active ? Number(active.dataset.r) : 250;
  }

  function renderTable() {
    const rows = history
      .filter((row) => row.kospi_disp != null && row.kosdaq_disp != null)
      .slice(-14)
      .reverse();

    $("histTable").querySelector("tbody").innerHTML = rows
      .map((row) => {
        const [kZoneKey, kZoneLabel] = zoneFor("kospi", row.kospi_disp);
        const [qZoneKey, qZoneLabel] = zoneFor("kosdaq", row.kosdaq_disp);
        return `
          <tr>
            <td>${row.date}</td>
            <td><strong>${fmt(row.kospi_disp, 2)}%</strong></td>
            <td><span class="zone-text ${kZoneKey}">${kZoneLabel}</span></td>
            <td><strong>${fmt(row.kosdaq_disp, 2)}%</strong></td>
            <td><span class="zone-text ${qZoneKey}">${qZoneLabel}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  async function loadRemoteJSON(name) {
    if (!REMOTE_BASE) {
      throw new Error("No remote data base configured");
    }
    const url = `${REMOTE_BASE}/${name}.json?ts=${Date.now()}`;
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) {
      throw new Error(`Failed to load remote ${name}`);
    }
    return response.json();
  }

  async function syncRemote(options = {}) {
    const { forceHistory = false, manual = false } = options;
    if (!REMOTE_BASE) {
      setSyncStatus("내장 데이터 사용 중");
      return;
    }

    try {
      setSyncStatus(manual ? "지금 최신 데이터 확인 중…" : "백그라운드 동기화 중…");
      const nextLatest = await loadRemoteJSON("latest");
      const shouldRefreshHistory =
        forceHistory || !lastHistorySyncAt || Date.now() - lastHistorySyncAt >= HISTORY_REFRESH_MS;
      let nextHistory = history;

      if (shouldRefreshHistory) {
        nextHistory = await loadRemoteJSON("history");
        lastHistorySyncAt = Date.now();
      }

      latest = nextLatest;
      history = nextHistory;
      renderAll();
      setSyncStatus(`${formatSyncTime(new Date())} 동기화 완료 · ${Math.round(REFRESH_MS / 60000)}분 간격`);
    } catch (error) {
      console.error(error);
      setSyncStatus("원격 동기화 실패 · 현재 화면 데이터 유지");
      if (manual) {
        showToast("최신 데이터를 가져오지 못했습니다.");
      }
    }
  }

  function wireControls() {
    $("rangeBtns").addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-r]");
      if (!btn) return;
      $("rangeBtns").querySelectorAll("button").forEach((el) => el.classList.toggle("on", el === btn));
      buildChart(Number(btn.dataset.r));
    });

    $("seriesToggles").addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-key]");
      if (!btn) return;
      const key = btn.dataset.key;
      VIS[key] = !VIS[key];
      btn.classList.toggle("on", VIS[key]);
      chart.setDatasetVisibility(SERIES_IDX[key], VIS[key]);
      chart.update();
    });

    $("refreshNowBtn").addEventListener("click", () => {
      syncRemote({ forceHistory: true, manual: true });
    });
  }

  async function fetchJSON(path) {
    const response = await fetch(path);
    if (!response.ok) {
      throw new Error(`Failed to load ${path}`);
    }
    return response.json();
  }

  async function init() {
    wireHeader();
    if (window.__KOSPI_DISPARITY_DATA__) {
      latest = window.__KOSPI_DISPARITY_DATA__.latest;
      history = window.__KOSPI_DISPARITY_DATA__.history;
    } else {
      latest = await fetchJSON("./data/latest.json");
      history = await fetchJSON("./data/history.json");
    }

    renderAll();
    wireControls();
    setSyncStatus(`초기 데이터 표시 완료 · ${Math.round(REFRESH_MS / 60000)}분 간격 대기`);

    await syncRemote({ forceHistory: true });
    autoRefreshTimer = window.setInterval(() => {
      syncRemote();
    }, REFRESH_MS);
  }

  init().catch((error) => {
    console.error(error);
    $("updatedAt").textContent = "데이터 로딩 실패";
    $("dataNote").textContent = "파일을 다시 확인해주세요.";
  });
})();
