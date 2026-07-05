(function () {
  "use strict";

  const CFG = window.SITE_CONFIG || {};
  const REMOTE_BASE = CFG.remoteDataBaseUrl || "";
  const REFRESH_MS = Number(CFG.refreshIntervalMs || 300000);
  const HISTORY_REFRESH_MS = Number(CFG.historyRefreshIntervalMs || 1800000);
  const THRESH = {
    kospi: { watch: -5, correction: -10, breach: -15 },
    kosdaq: { watch: -9, correction: -14, breach: -20 }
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

  function zoneFor(key, value) {
    const t = THRESH[key];
    if (value <= t.breach) return ["breach", "경계"];
    if (value <= t.correction) return ["correction", "조정"];
    if (value <= t.watch) return ["watch", "관심"];
    return ["normal", "정상"];
  }

  function markerPos(key, value) {
    const t = THRESH[key];
    if (value >= t.watch) {
      return 75 + clamp(((value - t.watch) / (0 - t.watch)) * 25, 0, 25);
    }
    if (value >= t.correction) {
      return 50 + ((value - t.correction) / (t.watch - t.correction)) * 25;
    }
    if (value >= t.breach) {
      return 25 + ((value - t.breach) / (t.correction - t.breach)) * 25;
    }
    const floor = t.breach * 1.6;
    return clamp(((value - floor) / (t.breach - floor)) * 25, 4, 25);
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
    const url = base ? `${base}/mdd.html` : window.location.href;
    const joiner = url.includes("?") ? "&" : "?";
    return `${url}${joiner}utm_source=share&utm_medium=button&utm_campaign=mdd`;
  }

  function wireHeader() {
    const dispTab = $("dispTab");
    const shareBtn = $("shareBtn");

    if (CFG.disparityUrl) {
      dispTab.href = CFG.disparityUrl;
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
        const [zoneKey, zoneLabel] = zoneFor(key, item.dd52);
        return `
          <article class="signal-item ${zoneKey}">
            <span class="signal-pill">${item.name}</span>
            <strong class="signal-title">${signed(item.dd52, 1)}%</strong>
            <p class="signal-copy">${zoneLabel} · 52주 고점 ${fmt(item.high_52w, 2)} 기준</p>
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
        const [zoneKey, zoneLabel] = zoneFor(key, item.dd52);
        const chg = item.change == null
          ? "—"
          : `${item.change > 0 ? "▲" : item.change < 0 ? "▼" : "—"} ${fmt(Math.abs(item.change), 2)} (${signed(item.change_pct || 0, 2)}%)`;

        return `
          <article class="idx-card">
            <div class="idx-head">
              <div class="idx-name">
                <span class="idx-dot ${key}"></span>
                <span>${item.name}</span>
              </div>
              <div class="idx-price">
                ${fmt(item.price, 2)}
                <span class="chg ${item.change > 0 ? "up" : item.change < 0 ? "down" : ""}">${chg}</span>
              </div>
            </div>

            <div class="dd-big ${zoneKey}">
              ${signed(item.dd52, 1)}<span class="pct">%</span>
            </div>

            <div class="zone-badge ${zoneKey}">
              ${zoneLabel}
            </div>

            <div class="idx-stats">
              <div class="stat-chip">
                <span class="k">52주 고점</span>
                <span class="v">${fmt(item.high_52w, 2)}</span>
              </div>
              <div class="stat-chip">
                <span class="k">사상 최고가 대비</span>
                <span class="v">${signed(item.dd_ath, 2)}%</span>
              </div>
              <div class="stat-chip">
                <span class="k">50일 이격도</span>
                <span class="v">${fmt(item.disparity, 2)}%</span>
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
      marker.style.left = `${markerPos(key, item.dd52)}%`;
      marker.hidden = false;
      $(valueId).textContent = `${signed(item.dd52, 1)}%`;
    });
  }

  function getSelectedRange() {
    const active = $("rangeBtns").querySelector("button.on");
    return active ? Number(active.dataset.r) : 250;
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
    const series = sliceHistory(days).filter((row) => row.kospi_dd != null && row.kosdaq_dd != null);
    const labels = series.map((row) => row.date);

    if (chart) {
      chart.destroy();
    }

    chart = new Chart($("mddChart"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "코스피",
            data: series.map((row) => row.kospi_dd),
            borderColor: css("--kospi"),
            backgroundColor: "transparent",
            pointRadius: 0,
            borderWidth: 2.1,
            tension: 0.18,
            hidden: !VIS.kospi
          },
          {
            label: "코스닥",
            data: series.map((row) => row.kosdaq_dd),
            borderColor: css("--kosdaq"),
            backgroundColor: "transparent",
            pointRadius: 0,
            borderWidth: 2.1,
            tension: 0.18,
            hidden: !VIS.kosdaq
          },
          {
            label: "조정 기준",
            data: labels.map(() => THRESH.kospi.correction),
            borderColor: css("--caution"),
            pointRadius: 0,
            borderDash: [6, 6],
            borderWidth: 1.3
          },
          {
            label: "경계 기준",
            data: labels.map(() => THRESH.kospi.breach),
            borderColor: "#7c3aed",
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
              label: (ctx) => `${ctx.dataset.label}: ${signed(ctx.parsed.y, 2)}%`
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
              callback: (value) => `${value}%`
            },
            grid: { color: "rgba(53, 39, 25, 0.08)" }
          }
        }
      }
    });

    $("mddChart").ondblclick = () => chart.resetZoom();
  }

  function renderTable() {
    const rows = history
      .filter((row) => row.kospi_dd != null && row.kosdaq_dd != null)
      .slice(-14)
      .reverse();

    $("histTable").querySelector("tbody").innerHTML = rows
      .map((row) => {
        const [kZoneKey, kZoneLabel] = zoneFor("kospi", row.kospi_dd);
        const [qZoneKey, qZoneLabel] = zoneFor("kosdaq", row.kosdaq_dd);
        return `
          <tr>
            <td>${row.date}</td>
            <td><strong>${signed(row.kospi_dd, 2)}%</strong></td>
            <td><span class="zone-text ${kZoneKey}">${kZoneLabel}</span></td>
            <td><strong>${signed(row.kosdaq_dd, 2)}%</strong></td>
            <td><span class="zone-text ${qZoneKey}">${qZoneLabel}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  async function fetchJSON(path) {
    const response = await fetch(path);
    if (!response.ok) {
      throw new Error(`Failed to load ${path}`);
    }
    return response.json();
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
    window.setInterval(() => {
      syncRemote();
    }, REFRESH_MS);
  }

  init().catch((error) => {
    console.error(error);
    $("updatedAt").textContent = "데이터 로딩 실패";
    $("dataNote").textContent = "파일을 다시 확인해주세요.";
  });
})();
