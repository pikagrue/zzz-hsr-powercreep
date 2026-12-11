(function () {
  const STORAGE_KEY = "zzz_powercreep_custom_appearances_v1";
  const PALETTE = [
    "#c8ff3d", "#38bdf8", "#fb7185", "#a78bfa", "#f59e0b", "#34d399",
    "#f472b6", "#60a5fa", "#fb923c", "#2dd4bf", "#e879f9", "#facc15",
    "#818cf8", "#4ade80", "#f87171", "#22d3ee", "#c084fc", "#a3e635",
    "#fda4af", "#7dd3fc", "#fcd34d", "#86efac", "#d8b4fe"
  ];

  let rawData = null;
  let customEntries = loadCustomEntries();
  let state = {
    targetPatch: "3.4",
    comparePatch: "3.3",
    metric: "hp",
    logScale: false,
    selectedBossIds: new Set(),
    activePreset: "top6",
    sortKey: "initialDate",
    sortDir: "asc",
    search: "",
    eraFilter: "all",
    hideZeroRate: true
  };

  let trajectoryChart = null;
  let inflationBarChart = null;
  let benchmarkChart = null;
  let debutCreepChart = null;
  let ehpChart = null;
  let stunChart = null;
  let scoreCurveChart = null;

  function loadCustomEntries() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    } catch {
      return [];
    }
  }

  function saveCustomEntries() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(customEntries));
  }

  function parsePatchNum(p) {
    if (!p) return 0;
    const parts = String(p).split(".").map(Number);
    return (parts[0] || 0) * 100 + (parts[1] || 0);
  }

  function daysBetween(startIso, endIso) {
    const a = new Date(startIso + "T00:00:00Z");
    const b = new Date(endIso + "T00:00:00Z");
    return Math.round((b - a) / 86400000);
  }

  function fmtNum(n) {
    return Math.round(n).toLocaleString("en-US");
  }

  function fmtMillions(n) {
    return (n / 1e6).toFixed(2) + "M";
  }

  function fmtPct(v, decimals = 2) {
    return v.toFixed(decimals) + "%";
  }

  function fmtSlashDate(iso) {
    const [y, m, d] = iso.split("-");
    return `${y}/${Number(m)}/${Number(d)}`;
  }

  function getMergedBosses() {
    const clones = rawData.zzzBosses.map((b) => ({
      ...b,
      appearances: b.appearances.map((a) => ({ ...a, isCustom: false }))
    }));

    for (const entry of customEntries) {
      let boss = clones.find((b) => b.id === entry.bossId);
      if (!boss) {
        boss = {
          id: entry.bossId,
          name: entry.bossName,
          era: parsePatchNum(entry.patch) >= 300 ? "3.x" : "2.x",
          initialDate: entry.date,
          initialHp: entry.hp,
          isCustomBoss: true,
          appearances: []
        };
        clones.push(boss);
      }
      boss.appearances.push({
        date: entry.date,
        hp: entry.hp,
        patch: entry.patch,
        isCustom: true
      });
      boss.appearances.sort((a, b) => a.date.localeCompare(b.date));
      boss.initialDate = boss.appearances[0].date;
      boss.initialHp = boss.appearances[0].hp;
    }

    return clones;
  }

  function getAllPatches(bosses) {
    const set = new Set(rawData.patches);
    for (const b of bosses) {
      for (const a of b.appearances) {
        if (parsePatchNum(a.patch) >= 107) set.add(a.patch);
      }
    }
    return Array.from(set).sort((a, b) => parsePatchNum(a) - parsePatchNum(b));
  }

  function computeBossMetricsAtPatch(boss, patchStr) {
    const cutoff = parsePatchNum(patchStr);
    const eligible = boss.appearances.filter((a) => parsePatchNum(a.patch) <= cutoff);
    if (!eligible.length) return null;

    const first = eligible[0];
    const latest = eligible[eligible.length - 1];
    const days = daysBetween(first.date, latest.date);
    const months = days / (rawData.meta.daysPerMonth || 30);
    const ratio = latest.hp / first.hp;
    const pctOfInitial = ratio * 100;
    const monthlyRate = months > 0 && ratio > 0 ? (Math.pow(ratio, 1 / months) - 1) * 100 : 0;

    // Recent segment momentum (last 2 appearances) vs lifetime rate
    let recentRate = null;
    let momentum = "single";
    if (eligible.length >= 2) {
      const prevApp = eligible[eligible.length - 2];
      const segDays = daysBetween(prevApp.date, latest.date);
      const segMonths = segDays / (rawData.meta.daysPerMonth || 30);
      if (segMonths > 0 && prevApp.hp > 0) {
        recentRate = (Math.pow(latest.hp / prevApp.hp, 1 / segMonths) - 1) * 100;
        if (eligible.length >= 3) {
          const diff = recentRate - monthlyRate;
          momentum = diff >= 1.2 ? "accelerating" : diff <= -1.2 ? "cooling" : "steady";
        } else {
          momentum = "steady";
        }
      }
    }

    const defVal = Number(boss.def || 952.8);
    // Lv.70 ZZZ DEF multiplier: 794 / (794 + DEF); standard boss DEF = 952.8 => 0.4545
    const stdMult = 794 / (794 + 952.8);
    const bossMult = 794 / (794 + defVal);
    const ehpFactor = stdMult / bossMult; // >1 means tankier than raw HP (high DEF), <1 means squishier (low DEF)

    return {
      id: boss.id,
      name: boss.name,
      era: boss.era,
      def: defVal,
      ehpFactor,
      latestEhp: Math.round(latest.hp * ehpFactor),
      stunInitial: Number(boss.stunInitial || 0),
      stunLatest: Number(boss.stunLatest || 0),
      anomInitial: Number(boss.anomInitial || 0),
      anomLatest: Number(boss.anomLatest || 0),
      isCustom: Boolean(boss.isCustomBoss) || eligible.some((a) => a.isCustom),
      initialDate: first.date,
      initialHp: first.hp,
      latestDate: latest.date,
      latestHp: latest.hp,
      days,
      months,
      pctOfInitial,
      monthlyRate,
      recentRate,
      momentum,
      appearances: eligible
    };
  }

  function computeCohortRows() {
    const bosses = getMergedBosses();
    const rows = [];
    for (const b of bosses) {
      const curr = computeBossMetricsAtPatch(b, state.targetPatch);
      if (!curr) continue;
      const prev = computeBossMetricsAtPatch(b, state.comparePatch);
      const prevRate = prev ? prev.monthlyRate : null;
      const delta = prevRate !== null ? curr.monthlyRate - prevRate : null;
      rows.push({
        ...curr,
        prevRate,
        delta
      });
    }
    return rows;
  }

  function median(values) {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function applyPreset(presetName, rows) {
    state.activePreset = presetName;
    const ids = new Set();
    if (presetName === "top6") {
      [...rows]
        .filter((r) => r.appearances.length >= 3)
        .sort((a, b) => b.pctOfInitial - a.pctOfInitial)
        .slice(0, 6)
        .forEach((r) => ids.add(r.id));
    } else if (presetName === "era1") {
      rows.filter((r) => r.era === "1.x").forEach((r) => ids.add(r.id));
    } else if (presetName === "era2") {
      rows.filter((r) => r.era === "2.x").forEach((r) => ids.add(r.id));
    } else if (presetName === "era3") {
      rows.filter((r) => r.era === "3.x").forEach((r) => ids.add(r.id));
    } else if (presetName === "outliers") {
      rows.filter((r) => r.monthlyRate >= 6.0).forEach((r) => ids.add(r.id));
    } else if (presetName === "all") {
      rows.forEach((r) => ids.add(r.id));
    }
    state.selectedBossIds = ids;
  }

  function populatePatchSelectors(patches) {
    const targetSel = document.getElementById("targetPatchSelect");
    const compareSel = document.getElementById("comparePatchSelect");
    targetSel.innerHTML = "";
    compareSel.innerHTML = "";

    for (const p of patches) {
      targetSel.append(new Option("Patch " + p, p, false, p === state.targetPatch));
      compareSel.append(new Option("Patch " + p, p, false, p === state.comparePatch));
    }
  }

  function renderKpis(rows) {
    const activeRates = rows.filter((r) => r.months >= 1 && r.monthlyRate > 0);
    const medRate = median(activeRates.map((r) => r.monthlyRate));
    const fastest = [...activeRates].sort((a, b) => b.monthlyRate - a.monthlyRate)[0];
    const highestHp = [...rows].sort((a, b) => b.latestHp - a.latestHp)[0];
    const hsrMocLong = rawData.benchmarks.find((b) => b.mode.includes("1.1 → 3.7"));
    const ratio = hsrMocLong && medRate > 0 ? (hsrMocLong.monthlyRatePct / medRate).toFixed(2) : "—";

    const doublingMonths = medRate > 0 ? (Math.log(2) / Math.log(1 + medRate / 100)).toFixed(1) : "—";

    const kpis = [
      {
        label: `ZZZ DA Median Monthly Rate (${state.targetPatch})`,
        value: `+${fmtPct(medRate)}/mo`,
        sub: `~${doublingMonths} months to double · ${activeRates.length} multi-cycle bosses`,
        cls: "accent-zzz"
      },
      {
        label: "Fastest Inflating Boss",
        value: fastest ? `+${fmtPct(fastest.monthlyRate)}/mo` : "—",
        sub: fastest ? `${fastest.name} (${fmtPct(fastest.pctOfInitial)} over ${fastest.months.toFixed(1)} mo)` : "—",
        cls: "accent-amber"
      },
      {
        label: "Highest Normal DA HP",
        value: highestHp ? fmtMillions(highestHp.latestHp) : "—",
        sub: highestHp ? `${highestHp.name} (${fmtSlashDate(highestHp.latestDate)})` : "—",
        cls: "accent-cyan"
      },
      {
        label: "HSR MoC vs. ZZZ DA Pace",
        value: hsrMocLong ? `${ratio}× faster` : "—",
        sub: hsrMocLong ? `HSR MoC 1.1→3.7: +${hsrMocLong.monthlyRatePct}%/mo vs ZZZ +${medRate.toFixed(2)}%/mo` : "—",
        cls: "accent-hsr"
      }
    ];

    document.getElementById("kpiGrid").innerHTML = kpis
      .map(
        (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-value ${k.cls}">${k.value}</div>
        <div class="kpi-sub">${k.sub}</div>
      </div>`
      )
      .join("");
  }

  function renderBossChips(rows) {
    const wrap = document.getElementById("bossChips");
    wrap.innerHTML = rows
      .map((r, idx) => {
        const color = PALETTE[idx % PALETTE.length];
        const active = state.selectedBossIds.has(r.id);
        return `
        <button class="boss-chip ${active ? "active" : ""}" data-boss-id="${r.id}" type="button">
          <span class="boss-dot" style="background:${color}"></span>
          <span>${r.name}</span>
        </button>`;
      })
      .join("");

    wrap.querySelectorAll(".boss-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.bossId;
        if (state.selectedBossIds.has(id)) state.selectedBossIds.delete(id);
        else state.selectedBossIds.add(id);
        state.activePreset = "";
        updatePresetButtons();
        renderBossChips(rows);
        renderTrajectoryChart(rows);
      });
    });
  }

  function updatePresetButtons() {
    document.querySelectorAll("#presetBar .chip-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.preset === state.activePreset);
    });
  }

  function renderTrajectoryChart(rows) {
    const ctx = document.getElementById("trajectoryChart").getContext("2d");
    const datasets = [];

    rows.forEach((r, idx) => {
      if (!state.selectedBossIds.has(r.id)) return;
      const color = PALETTE[idx % PALETTE.length];
      datasets.push({
        label: r.name,
        data: r.appearances.map((a) => ({
          x: a.date,
          y: state.metric === "hp" ? +(a.hp / 1e6).toFixed(2) : +((a.hp / r.initialHp) * 100).toFixed(2),
          rawHp: a.hp,
          patch: a.patch
        })),
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2.3,
        pointRadius: 4,
        pointHoverRadius: 6,
        tension: 0.16
      });
    });

    if (trajectoryChart) trajectoryChart.destroy();
    trajectoryChart = new Chart(ctx, {
      type: "line",
      data: { datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "nearest", intersect: false },
        plugins: {
          legend: {
            display: datasets.length <= 10,
            labels: { color: "#cfd9eb", boxWidth: 12, font: { size: 11 } }
          },
          tooltip: {
            backgroundColor: "#0f1520",
            borderColor: "#33415c",
            borderWidth: 1,
            callbacks: {
              label(context) {
                const pt = context.raw;
                if (state.metric === "hp") {
                  return `${context.dataset.label}: ${fmtMillions(pt.rawHp)} (${fmtNum(pt.rawHp)}) · Patch ${pt.patch}`;
                }
                return `${context.dataset.label}: ${pt.y.toFixed(2)}% (${fmtMillions(pt.rawHp)}) · Patch ${pt.patch}`;
              }
            }
          }
        },
        scales: {
          x: {
            type: "time",
            time: { unit: "month", tooltipFormat: "yyyy-MM-dd" },
            grid: { color: "rgba(255,255,255,0.05)" },
            ticks: { color: "#93a1bc" }
          },
          y: {
            type: state.logScale ? "logarithmic" : "linear",
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: {
              color: "#93a1bc",
              callback(val) {
                return state.metric === "hp" ? val + "M" : val + "%";
              }
            },
            title: {
              display: true,
              text: state.metric === "hp" ? "Cumulative Normal DA HP (Millions)" : "% of Boss Initial HP",
              color: "#93a1bc"
            }
          }
        }
      }
    });
  }

  function renderHardMode() {
    const wrap = document.getElementById("hardModeGrid");
    wrap.innerHTML = (rawData.hardModeSnapshots || [])
      .map(
        (h) => `
      <div class="hard-card">
        <div class="hm-period">Season ${h.seasonId} · ${h.period}</div>
        <div class="hm-name">${h.bossName}</div>
        <div class="hm-hp">${fmtNum(h.totalHp)} HP (${fmtMillions(h.totalHp)})</div>
        <div class="kpi-sub">Base stats.hp: ${fmtNum(h.baseHp)} × 15.80 · Weakness: ${h.weakness}</div>
      </div>`
      )
      .join("");
  }

  function renderInflationBarChart(rows) {
    const ctx = document.getElementById("inflationBarChart").getContext("2d");
    const filtered = state.hideZeroRate
      ? rows.filter((r) => r.monthlyRate > 0)
      : [...rows];
    const sorted = [...filtered].sort((a, b) => b.monthlyRate - a.monthlyRate);
    const med = median(sorted.filter((r) => r.monthlyRate > 0).map((r) => r.monthlyRate));

    if (inflationBarChart) inflationBarChart.destroy();
    inflationBarChart = new Chart(ctx, {
      type: "bar",
      data: {
        labels: sorted.map((r) => r.name),
        datasets: [
          {
            label: `Monthly HP Inflation % (Patch ${state.targetPatch})`,
            data: sorted.map((r) => +r.monthlyRate.toFixed(2)),
            backgroundColor: sorted.map((r) =>
              r.monthlyRate >= med + 1.5
                ? "rgba(251, 113, 133, 0.82)"
                : r.monthlyRate <= med - 1.5
                  ? "rgba(52, 211, 153, 0.78)"
                  : "rgba(200, 255, 61, 0.78)"
            ),
            borderRadius: 6
          }
        ]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#0f1520",
            borderColor: "#33415c",
            borderWidth: 1,
            callbacks: {
              label(ctx) {
                const r = sorted[ctx.dataIndex];
                return `+${r.monthlyRate.toFixed(2)}%/mo (${r.pctOfInitial.toFixed(1)}% over ${r.months.toFixed(1)} mo · Median ${med.toFixed(2)}%)`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc", callback: (v) => `+${v}%` },
            title: { display: true, text: `Compound Monthly HP Inflation (Cohort Median: +${med.toFixed(2)}%/mo)`, color: "#93a1bc" }
          },
          y: {
            grid: { display: false },
            ticks: { color: "#dce6f7", font: { size: 11 } }
          }
        }
      }
    });
  }

  function renderTable(rows) {
    document.getElementById("prevRateHeader").textContent = `Rate (${state.comparePatch})`;
    document.getElementById("currRateHeader").textContent = `Rate (${state.targetPatch})`;

    let filtered = rows.filter((r) => {
      if (state.eraFilter !== "all" && r.era !== state.eraFilter) return false;
      if (state.search && !r.name.toLowerCase().includes(state.search.toLowerCase())) return false;
      return true;
    });

    filtered.sort((a, b) => {
      const k = state.sortKey;
      const av = a[k] ?? -9999;
      const bv = b[k] ?? -9999;
      const cmp = typeof av === "string" ? av.localeCompare(bv) : av - bv;
      return state.sortDir === "asc" ? cmp : -cmp;
    });

    const tbody = document.getElementById("bossTableBody");
    tbody.innerHTML = filtered
      .map((r) => {
        const eraCls = r.era === "1.x" ? "badge-era-1" : r.era === "2.x" ? "badge-era-2" : "badge-era-3";
        const rateCls = r.monthlyRate >= 7.5 ? "badge-hot" : r.monthlyRate === 0 ? "badge-flat" : "badge-cool";
        let deltaHtml = '<span class="delta-flat">—</span>';
        if (r.delta !== null) {
          const sign = r.delta > 0.005 ? "+" : "";
          const cls = r.delta > 0.005 ? "delta-up" : r.delta < -0.005 ? "delta-down" : "delta-flat";
          deltaHtml = `<span class="${cls}">${sign}${r.delta.toFixed(2)}%</span>`;
        }
        let momentumHtml = '<span class="badge badge-flat">—</span>';
        if (r.momentum === "accelerating") {
          momentumHtml = `<span class="badge badge-hot" title="Last segment: +${r.recentRate.toFixed(2)}%/mo">🔥 +${r.recentRate.toFixed(1)}%</span>`;
        } else if (r.momentum === "cooling") {
          momentumHtml = `<span class="badge badge-cool" title="Last segment: +${r.recentRate.toFixed(2)}%/mo">❄️ +${r.recentRate.toFixed(1)}%</span>`;
        } else if (r.recentRate !== null) {
          momentumHtml = `<span class="badge badge-flat" title="Last segment: +${r.recentRate.toFixed(2)}%/mo">Steady</span>`;
        }
        return `
        <tr>
          <td><strong>${r.name}</strong>${r.isCustom ? '<span class="badge badge-custom">CUSTOM</span>' : ""}</td>
          <td><span class="badge ${eraCls}">${r.era}</span></td>
          <td class="num">${fmtSlashDate(r.initialDate)}</td>
          <td class="num">${fmtNum(r.initialHp)}</td>
          <td class="num">${fmtSlashDate(r.latestDate)}</td>
          <td class="num">${fmtNum(r.latestHp)}</td>
          <td class="num">${fmtPct(r.pctOfInitial)}</td>
          <td class="num">${r.months.toFixed(2)}</td>
          <td class="num">${r.prevRate !== null ? fmtPct(r.prevRate) : "—"}</td>
          <td class="num"><span class="badge ${rateCls}">${fmtPct(r.monthlyRate)}</span></td>
          <td class="num">${deltaHtml}</td>
          <td class="num">${momentumHtml}</td>
        </tr>`;
      })
      .join("");
  }

  function renderBenchmarks(rows) {
    const activeRates = rows.filter((r) => r.months >= 1 && r.monthlyRate > 0);
    const zzzMedian = median(activeRates.map((r) => r.monthlyRate));
    const zzzMax = activeRates.length ? Math.max(...activeRates.map((r) => r.monthlyRate)) : 0;

    const combined = [
      {
        game: "ZZZ",
        mode: `Deadly Assault Median (${state.targetPatch})`,
        months: median(activeRates.map((r) => r.months)),
        totalMultiplierPct: median(activeRates.map((r) => r.pctOfInitial)),
        monthlyRatePct: +zzzMedian.toFixed(2),
        notes: `Live median across ${activeRates.length} multi-cycle DA bosses`
      },
      {
        game: "ZZZ",
        mode: `Deadly Assault Fastest Boss (${state.targetPatch})`,
        months: activeRates.sort((a, b) => b.monthlyRate - a.monthlyRate)[0]?.months || 0,
        totalMultiplierPct: activeRates[0]?.pctOfInitial || 100,
        monthlyRatePct: +zzzMax.toFixed(2),
        notes: `Highest individual boss (${activeRates[0]?.name || "—"})`
      },
      ...rawData.benchmarks
    ];

    const ctx = document.getElementById("benchmarkChart").getContext("2d");
    if (benchmarkChart) benchmarkChart.destroy();
    benchmarkChart = new Chart(ctx, {
      type: "bar",
      data: {
        labels: combined.map((c) => `${c.game} · ${c.mode}`),
        datasets: [
          {
            label: "Monthly HP Inflation (%)",
            data: combined.map((c) => c.monthlyRatePct),
            backgroundColor: combined.map((c) => (c.game === "ZZZ" ? "rgba(200, 255, 61, 0.8)" : "rgba(167, 139, 250, 0.82)")),
            borderRadius: 6
          }
        ]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: {
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc", callback: (v) => `+${v}%/mo` }
          },
          y: {
            grid: { display: false },
            ticks: { color: "#dce6f7", font: { size: 11 } }
          }
        }
      }
    });

    document.getElementById("benchmarkTableBody").innerHTML = combined
      .map((c) => {
        const dbl = c.monthlyRatePct > 0 ? (Math.log(2) / Math.log(1 + c.monthlyRatePct / 100)).toFixed(1) + " mo" : "—";
        const badge = c.game === "ZZZ" ? "badge-era-3" : "badge-era-2";
        return `
        <tr>
          <td><span class="badge ${badge}">${c.game}</span></td>
          <td><strong>${c.mode}</strong></td>
          <td class="num">${c.months.toFixed(2)}</td>
          <td class="num">${c.totalMultiplierPct.toFixed(2)}%</td>
          <td class="num"><strong>+${c.monthlyRatePct.toFixed(2)}%/mo</strong></td>
          <td class="num">${dbl}</td>
          <td style="white-space:normal;color:var(--muted)">${c.notes}</td>
        </tr>`;
      })
      .join("");

    // Populate calculator presets
    const sel = document.getElementById("calcBossPreset");
    const prevVal = sel.value;
    sel.innerHTML = `<option value="">— Choose a boss or mode —</option>`;
    rows.forEach((r) => {
      sel.append(new Option(`ZZZ · ${r.name} (${fmtMillions(r.latestHp)}, +${r.monthlyRate.toFixed(2)}%/mo)`, `boss:${r.id}`));
    });
    rawData.benchmarks.forEach((b, i) => {
      sel.append(new Option(`${b.game} · ${b.mode} (+${b.monthlyRatePct}%/mo)`, `bench:${i}`));
    });
    if (prevVal) sel.value = prevVal;
    updateCalculator();
  }

  function updateCalculator() {
    const base = Number(document.getElementById("calcBaseHp").value) || 0;
    const rate = Number(document.getElementById("calcMonthlyRate").value) || 0;
    const months = Number(document.getElementById("calcMonths").value) || 12;

    const factor = Math.pow(1 + rate / 100, months);
    const projected = base * factor;
    const doubling = rate > 0 ? Math.log(2) / Math.log(1 + rate / 100) : Infinity;

    document.getElementById("calcResults").innerHTML = `
      <div class="calc-box">
        <div class="cb-label">HP in ${months} Months</div>
        <div class="cb-val">${fmtMillions(projected)}</div>
        <div class="kpi-sub">${fmtNum(projected)}</div>
      </div>
      <div class="calc-box">
        <div class="cb-label">Total Multiplier</div>
        <div class="cb-val">${(factor * 100).toFixed(1)}%</div>
        <div class="kpi-sub">${factor.toFixed(2)}× baseline</div>
      </div>
      <div class="calc-box">
        <div class="cb-label">HP Doubling Time</div>
        <div class="cb-val">${Number.isFinite(doubling) ? doubling.toFixed(1) + " mo" : "Never"}</div>
        <div class="kpi-sub">At +${rate.toFixed(2)}%/30d</div>
      </div>`;
  }

  function generateMarkdown(rows) {
    const sortKey = document.getElementById("mdSortSelect").value;
    const includeIntro = document.getElementById("mdIncludeIntro").checked;
    const sorted = [...rows].sort((a, b) => {
      if (sortKey === "initialDate") return a.initialDate.localeCompare(b.initialDate);
      return b[sortKey] - a[sortKey];
    });

    const header = `| Boss Name | Initial Date | Latest Date | HP % of Initial | Months (30d) | Monthly Rate (${state.comparePatch}) | Monthly Rate (${state.targetPatch}) |`;
    const sep = `| --- | --- | --- | ---: | ---: | ---: | ---: |`;
    const lines = sorted.map((r) => {
      const prev = r.prevRate !== null ? fmtPct(r.prevRate) : "—";
      return `| ${r.name} | ${fmtSlashDate(r.initialDate)} | ${fmtSlashDate(r.latestDate)} | ${fmtPct(r.pctOfInitial)} | ${r.months.toFixed(2)} | ${prev} | ${fmtPct(r.monthlyRate)} |`;
    });

    let md = "";
    if (includeIntro) {
      const med = median(rows.filter((r) => r.months >= 1 && r.monthlyRate > 0).map((r) => r.monthlyRate));
      md += `## ZZZ Deadly Assault Boss HP Inflation Rates (Patch ${state.targetPatch})\n\n`;
      md += `**Methodology:** Data sourced from [zzz.nanoka.cc/boss](https://zzz.nanoka.cc/boss) (Normal Mode cumulative 1~29 HP = 8.74× base). `;
      md += `Monthly HP Inflation Rate uses compound 30-day months: \`(Latest HP / Initial HP)^(1 / (Days / 30)) - 1\`. `;
      md += `Current cohort median across multi-cycle bosses: **+${med.toFixed(2)}%/month**.\n\n`;
    }

    md += [header, sep, ...lines].join("\n");

    if (includeIntro) {
      md += `\n\n### HSR Endgame Comparison\n\n`;
      md += `| Mode & Patch Range | Months (30d) | HP % of Start | Monthly Inflation Rate |\n`;
      md += `| --- | ---: | ---: | ---: |\n`;
      rawData.benchmarks
        .filter((b) => b.game === "HSR")
        .slice(0, 4)
        .forEach((b) => {
          md += `| HSR ${b.mode} | ${b.months.toFixed(2)} | ${b.totalMultiplierPct.toFixed(2)}% | ${b.monthlyRatePct.toFixed(2)}% |\n`;
        });
    }

    return md;
  }

  function renderMarkdown(rows) {
    document.getElementById("markdownOutput").value = generateMarkdown(rows);
  }

  function exportCsv(rows) {
    const cols = ["Boss Name", "Era", "Initial Date", "Initial HP", "Latest Date", "Latest HP", "HP % of Initial", "Months (30d)", `Rate (${state.comparePatch})`, `Rate (${state.targetPatch})`];
    const csvLines = [
      cols.join(","),
      ...rows.map((r) =>
        [
          `"${r.name.replace(/"/g, '""')}"`,
          r.era,
          r.initialDate,
          r.initialHp,
          r.latestDate,
          r.latestHp,
          r.pctOfInitial.toFixed(2) + "%",
          r.months.toFixed(2),
          r.prevRate !== null ? r.prevRate.toFixed(2) + "%" : "",
          r.monthlyRate.toFixed(2) + "%"
        ].join(",")
      )
    ];
    downloadFile(`zzz-da-hp-patch-${state.targetPatch}.csv`, csvLines.join("\n"), "text/csv");
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
  }

  function fmtDps(hpPerSec) {
    return hpPerSec >= 1e6 ? (hpPerSec / 1e6).toFixed(2) + "M/s" : Math.round(hpPerSec / 1e3).toLocaleString("en-US") + "k/s";
  }

  function exactHpFractionForDamagePoints(targetDmgPts) {
    const bars = rawData.bossAdjustBars;
    if (!bars || !bars.length) {
      return { fraction: targetDmgPts >= 60000 ? 1 : Math.pow(targetDmgPts / 60000, 1.18), barNumber: 29 * (targetDmgPts / 60000) };
    }
    const totalMult = bars.reduce((a, b) => a + b.hpMult, 0);
    if (targetDmgPts <= 0) return { fraction: 0, barNumber: 0 };
    if (targetDmgPts >= 60000) return { fraction: 1, barNumber: bars.length };

    let cumPts = 0;
    let cumHp = 0;
    for (const b of bars) {
      if (cumPts + b.pts >= targetDmgPts) {
        const fracInBar = (targetDmgPts - cumPts) / b.pts;
        const hpNeededMult = cumHp + b.hpMult * fracInBar;
        return {
          fraction: hpNeededMult / totalMult,
          barNumber: (b.bar - 1) + fracInBar
        };
      }
      cumPts += b.pts;
      cumHp += b.hpMult;
    }
    return { fraction: 1, barNumber: bars.length };
  }

  function renderMechanicsTab(rows) {
    // 1) Raw HP vs Standard-DEF eHP grouped horizontal bar chart
    const sortedEhp = [...rows].sort((a, b) => b.latestEhp - a.latestEhp);
    const ehpCtx = document.getElementById("ehpChart").getContext("2d");
    if (ehpChart) ehpChart.destroy();
    ehpChart = new Chart(ehpCtx, {
      type: "bar",
      data: {
        labels: sortedEhp.map((r) => `${r.name} (${r.def} DEF)`),
        datasets: [
          {
            label: "Standard-DEF eHP (Attack / Anomaly)",
            data: sortedEhp.map((r) => +(r.latestEhp / 1e6).toFixed(2)),
            backgroundColor: sortedEhp.map((r) =>
              r.def > 1200 ? "rgba(251, 113, 133, 0.85)" : r.def < 600 ? "rgba(56, 189, 248, 0.85)" : "rgba(200, 255, 61, 0.82)"
            ),
            borderRadius: 4
          },
          {
            label: "Raw HP (Rupture / Sheer Force)",
            data: sortedEhp.map((r) => +(r.latestHp / 1e6).toFixed(2)),
            backgroundColor: "rgba(167, 139, 250, 0.45)",
            borderRadius: 4
          }
        ]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: "#cfd9eb", font: { size: 11 } } },
          tooltip: {
            backgroundColor: "#0f1520",
            borderColor: "#33415c",
            borderWidth: 1,
            callbacks: {
              label(c) { return `${c.dataset.label}: ${c.raw}M HP`; }
            }
          }
        },
        scales: {
          x: {
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc", callback: (v) => v + "M" }
          },
          y: {
            grid: { display: false },
            ticks: { color: "#dce6f7", font: { size: 10.5 } }
          }
        }
      }
    });

    // 2) Stun Threshold chart
    const sortedStun = [...rows].filter((r) => r.stunLatest > 0).sort((a, b) => b.stunLatest - a.stunLatest);
    const stunCtx = document.getElementById("stunChart").getContext("2d");
    if (stunChart) stunChart.destroy();
    stunChart = new Chart(stunCtx, {
      type: "bar",
      data: {
        labels: sortedStun.map((r) => r.name),
        datasets: [
          {
            label: "Stun / Daze Bar",
            data: sortedStun.map((r) => Math.round(r.stunLatest)),
            backgroundColor: sortedStun.map((r) =>
              r.stunLatest > r.stunInitial ? "rgba(251, 113, 133, 0.88)" : r.era === "3.x" ? "rgba(245, 158, 11, 0.82)" : "rgba(56, 189, 248, 0.72)"
            ),
            borderRadius: 5
          }
        ]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label(c) {
                const r = sortedStun[c.dataIndex];
                const buff = r.stunLatest > r.stunInitial ? ` (buffed from ${Math.round(r.stunInitial)}!)` : "";
                return `Stun: ${Math.round(r.stunLatest).toLocaleString()} · Anom: +${r.anomLatest}%${buff}`;
              }
            }
          }
        },
        scales: {
          x: {
            min: 10000,
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc" }
          },
          y: {
            grid: { display: false },
            ticks: { color: "#dce6f7", font: { size: 10 } }
          }
        }
      }
    });

    // 3) Exact 29-bar score curve
    const bars = rawData.bossAdjustBars || [];
    const totalMult = bars.reduce((a, b) => a + b.hpMult, 0) || 8.74;
    let cumHp = 0;
    let cumPts = 0;
    const pts = [{ x: 0, y: 0, bar: 0 }];
    for (const b of bars) {
      cumHp += b.hpMult;
      cumPts += b.pts;
      pts.push({ x: +((cumHp / totalMult) * 100).toFixed(2), y: cumPts, bar: b.bar });
    }
    const scCtx = document.getElementById("scoreCurveChart").getContext("2d");
    if (scoreCurveChart) scoreCurveChart.destroy();
    scoreCurveChart = new Chart(scCtx, {
      type: "line",
      data: {
        datasets: [
          {
            label: "Damage Points vs % of Total HP Dealt",
            data: pts,
            borderColor: "#c8ff3d",
            backgroundColor: "rgba(200, 255, 61, 0.12)",
            fill: true,
            borderWidth: 2.5,
            pointRadius: 3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label(c) {
                return `Bar ${c.raw.bar}/29: ${c.raw.x}% of Total HP → ${c.raw.y.toLocaleString()} Damage Pts`;
              }
            }
          }
        },
        scales: {
          x: {
            type: "linear",
            min: 0,
            max: 100,
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc", callback: (v) => v + "%" },
            title: { display: true, text: "% of Total 1~29 HP Dealt", color: "#93a1bc" }
          },
          y: {
            min: 0,
            max: 60000,
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc", callback: (v) => (v / 1000) + "k" },
            title: { display: true, text: "Damage Score Points", color: "#93a1bc" }
          }
        }
      }
    });
  }

  function renderDebutAndDps(rows) {
    const byDebut = [...rows].sort((a, b) => a.initialDate.localeCompare(b.initialDate));
    const ctx = document.getElementById("debutCreepChart").getContext("2d");
    if (debutCreepChart) debutCreepChart.destroy();

    const eraColor = (era) => (era === "1.x" ? "#38bdf8" : era === "2.x" ? "#a78bfa" : "#c8ff3d");

    debutCreepChart = new Chart(ctx, {
      type: "scatter",
      data: {
        datasets: [
          {
            label: "Boss Debut HP (Normal Mode 1~29)",
            data: byDebut.map((r) => ({ x: r.initialDate, y: +(r.initialHp / 1e6).toFixed(2), name: r.name, era: r.era, rawHp: r.initialHp })),
            backgroundColor: byDebut.map((r) => eraColor(r.era)),
            pointBorderColor: "#0b0e14",
            borderWidth: 1.5,
            pointRadius: 7,
            pointHoverRadius: 9,
            showLine: true,
            borderColor: "rgba(200, 255, 61, 0.35)",
            tension: 0.25
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#0f1520",
            borderColor: "#33415c",
            borderWidth: 1,
            callbacks: {
              label(c) {
                const pt = c.raw;
                return `${pt.name} (${pt.era} debut ${pt.x}): ${fmtMillions(pt.rawHp)} (${fmtNum(pt.rawHp)} HP)`;
              }
            }
          }
        },
        scales: {
          x: {
            type: "time",
            time: { unit: "month" },
            grid: { color: "rgba(255,255,255,0.05)" },
            ticks: { color: "#93a1bc" }
          },
          y: {
            grid: { color: "rgba(255,255,255,0.06)" },
            ticks: { color: "#93a1bc", callback: (v) => v + "M" },
            title: { display: true, text: "Boss Debut HP (Millions)", color: "#93a1bc" }
          }
        }
      }
    });

    const perfPts = Number(document.getElementById("perfPointsSlider").value) || 0;
    const goalPts = Number(document.getElementById("dpsGoalSelect").value) || 20000;
    const archetype = document.getElementById("dpsArchetypeSelect")?.value || "ehp";
    document.getElementById("perfPointsLabel").textContent = perfPts.toLocaleString("en-US");

    const dmgPtsNeeded = Math.max(0, Math.min(60000, goalPts - perfPts));
    const exact = exactHpFractionForDamagePoints(dmgPtsNeeded);
    const zeroPerf = exactHpFractionForDamagePoints(Math.min(60000, goalPts));
    const savedPct = zeroPerf.fraction > 0 ? ((1 - exact.fraction / zeroPerf.fraction) * 100).toFixed(1) : "0.0";

    document.getElementById("exactBarSummary").textContent =
      `Exact boss_adjust requirement for ${goalPts.toLocaleString()} pts (${dmgPtsNeeded.toLocaleString()} dmg pts + ${perfPts.toLocaleString()} perf pts): Bar ${exact.barNumber.toFixed(1)} / 29 = ${(exact.fraction * 100).toFixed(2)}% of total HP (${perfPts > 0 ? `saving ${savedPct}% HP vs 0 perf pts` : "0 perf pts baseline"}).`;

    const sortedDps = [...rows].sort((a, b) => (archetype === "ehp" ? b.latestEhp - a.latestEhp : b.latestHp - a.latestHp));
    document.getElementById("dpsTableBody").innerHTML = sortedDps
      .map((r) => {
        const hpBasis = archetype === "ehp" ? r.latestEhp : r.latestHp;
        const latestKillDps = hpBasis / 180;
        const goalHp = hpBasis * exact.fraction;
        const goalDps = goalHp / 180;
        const creepMult = r.latestHp / r.initialHp;
        const defBadge = r.def < 600
          ? `<span class="badge badge-era-1">476 DEF (0.73×)</span>`
          : r.def > 1200
            ? `<span class="badge badge-hot">1588 DEF (1.36×)</span>`
            : `<span class="badge badge-flat">953 DEF (1.0×)</span>`;
        const stunBadge = r.stunLatest > r.stunInitial
          ? `<span style="color:var(--danger)">${Math.round(r.stunLatest).toLocaleString()} ↑</span>`
          : `${Math.round(r.stunLatest).toLocaleString()}`;
        return `
        <tr>
          <td><strong>${r.name}</strong></td>
          <td>${defBadge}</td>
          <td class="num">${stunBadge} · +${r.anomLatest}%</td>
          <td class="num">${fmtDps(latestKillDps)}</td>
          <td class="num">${fmtMillions(goalHp)}</td>
          <td class="num" style="color:var(--zzz)"><strong>${fmtDps(goalDps)}</strong></td>
          <td class="num">${creepMult.toFixed(2)}×</td>
        </tr>`;
      })
      .join("");
  }

  function exportChartPng(chartKey) {
    const map = {
      trajectory: { chart: trajectoryChart, title: `ZZZ Deadly Assault Boss HP Trajectories (Patch ${state.targetPatch})`, file: `zzz-da-trajectories-${state.targetPatch}.png` },
      ehp:        { chart: ehpChart, title: `ZZZ DA Raw HP vs Standard-DEF Effective HP (Patch ${state.targetPatch})`, file: `zzz-da-ehp-${state.targetPatch}.png` },
      stun:       { chart: stunChart, title: `ZZZ Deadly Assault Stun / Daze Thresholds (Patch ${state.targetPatch})`, file: `zzz-da-stun-${state.targetPatch}.png` },
      scoreCurve: { chart: scoreCurveChart, title: `ZZZ Deadly Assault Exact 29-Bar Score Curve (boss_adjust)`, file: `zzz-da-score-curve.png` },
      debut:      { chart: debutCreepChart, title: `ZZZ Deadly Assault Debut HP Creep (Patch ${state.targetPatch})`, file: `zzz-da-debut-creep-${state.targetPatch}.png` },
      inflation:  { chart: inflationBarChart, title: `ZZZ DA Compound Monthly HP Inflation (Patch ${state.targetPatch})`, file: `zzz-da-inflation-${state.targetPatch}.png` },
      benchmark:  { chart: benchmarkChart, title: `ZZZ vs HSR Endgame Monthly HP Inflation`, file: `zzz-vs-hsr-inflation.png` }
    };
    const item = map[chartKey];
    if (!item || !item.chart) return;

    const src = item.chart.canvas;
    const pad = 28;
    const headerH = 54;
    const out = document.createElement("canvas");
    out.width = src.width + pad * 2;
    out.height = src.height + pad * 2 + headerH;
    const ctx = out.getContext("2d");

    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.fillStyle = "#eef2f9";
    ctx.font = "bold 20px Inter, sans-serif";
    ctx.fillText(item.title, pad, pad + 22);
    ctx.fillStyle = "#93a1bc";
    ctx.font = "13px JetBrains Mono, monospace";
    ctx.fillText(`Source: zzz.nanoka.cc/boss · Updated ${rawData.meta.lastUpdated} · pikagrue.github.io/zzz-hsr-powercreep`, pad, pad + 42);
    ctx.drawImage(src, pad, pad + headerH);

    const a = document.createElement("a");
    a.href = out.toDataURL("image/png");
    a.download = item.file;
    a.click();
    showToast(`Saved ${item.file}`);
  }

  function syncUrlFromState() {
    const activeTab = document.querySelector(".tab.active")?.dataset.tab || "trajectories";
    const params = new URLSearchParams();
    params.set("tab", activeTab);
    params.set("patch", state.targetPatch);
    params.set("compare", state.comparePatch);
    if (state.activePreset) params.set("preset", state.activePreset);
    if (state.metric !== "hp") params.set("metric", state.metric);
    return `${window.location.origin}${window.location.pathname}?${params.toString()}`;
  }

  function applyUrlParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("patch")) state.targetPatch = params.get("patch");
    if (params.get("compare")) state.comparePatch = params.get("compare");
    if (params.get("preset")) state.activePreset = params.get("preset");
    if (params.get("metric") === "pct") state.metric = "pct";
    const tab = params.get("tab");
    if (tab && document.getElementById("tab-" + tab)) {
      document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + tab));
    }
  }

  function renderAll() {
    const bosses = getMergedBosses();
    const patches = getAllPatches(bosses);
    if (!patches.includes(state.targetPatch)) state.targetPatch = patches[patches.length - 1];
    populatePatchSelectors(patches);

    const rows = computeCohortRows();
    if (!state.selectedBossIds.size && state.activePreset) {
      applyPreset(state.activePreset, rows);
    }

    renderKpis(rows);
    renderBossChips(rows);
    renderTrajectoryChart(rows);
    renderHardMode();
    renderMechanicsTab(rows);
    renderDebutAndDps(rows);
    renderInflationBarChart(rows);
    renderTable(rows);
    renderBenchmarks(rows);
    renderMarkdown(rows);

    document.getElementById("lastUpdatedLabel").textContent = rawData.meta.lastUpdated;
    document.getElementById("customEntryStatus").textContent = customEntries.length
      ? `${customEntries.length} custom browser-local appearance(s) active`
      : "No custom local overrides";
  }

  function bindEvents() {
    document.querySelectorAll(".tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
        btn.classList.add("active");
        document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
      });
    });

    document.getElementById("targetPatchSelect").addEventListener("change", (e) => {
      state.targetPatch = e.target.value;
      renderAll();
    });

    document.getElementById("comparePatchSelect").addEventListener("change", (e) => {
      state.comparePatch = e.target.value;
      renderAll();
    });

    document.querySelectorAll("#metricToggle .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#metricToggle .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.metric = btn.dataset.metric;
        renderTrajectoryChart(computeCohortRows());
      });
    });

    document.getElementById("logScaleToggle").addEventListener("change", (e) => {
      state.logScale = e.target.checked;
      renderTrajectoryChart(computeCohortRows());
    });

    document.querySelectorAll("#presetBar .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rows = computeCohortRows();
        applyPreset(btn.dataset.preset, rows);
        updatePresetButtons();
        renderBossChips(rows);
        renderTrajectoryChart(rows);
      });
    });

    document.getElementById("hideZeroRateToggle").addEventListener("change", (e) => {
      state.hideZeroRate = e.target.checked;
      renderInflationBarChart(computeCohortRows());
    });

    document.getElementById("bossSearchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      renderTable(computeCohortRows());
    });

    document.getElementById("eraFilterSelect").addEventListener("change", (e) => {
      state.eraFilter = e.target.value;
      renderTable(computeCohortRows());
    });

    document.querySelectorAll("#bossTable th[data-sort]").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else {
          state.sortKey = key;
          state.sortDir = key === "name" || key === "initialDate" ? "asc" : "desc";
        }
        renderTable(computeCohortRows());
      });
    });

    document.getElementById("exportCsvBtn").addEventListener("click", () => exportCsv(computeCohortRows()));

    const copyMd = () => {
      const md = generateMarkdown(computeCohortRows());
      document.getElementById("markdownOutput").value = md;
      navigator.clipboard.writeText(md).then(
        () => showToast("Reddit Markdown copied to clipboard!"),
        () => showToast("Select the text in Reddit Markdown Studio to copy.")
      );
    };

    document.getElementById("quickCopyMdBtn").addEventListener("click", copyMd);
    document.getElementById("copyMarkdownBtn").addEventListener("click", copyMd);
    document.getElementById("shareLinkBtn").addEventListener("click", () => {
      const link = syncUrlFromState();
      navigator.clipboard.writeText(link).then(
        () => showToast("Shareable view link copied!"),
        () => showToast(link)
      );
    });
    document.querySelectorAll(".export-png-btn").forEach((btn) => {
      btn.addEventListener("click", () => exportChartPng(btn.dataset.chart));
    });
    document.getElementById("perfPointsSlider").addEventListener("input", () => renderDebutAndDps(computeCohortRows()));
    document.getElementById("dpsGoalSelect").addEventListener("change", () => renderDebutAndDps(computeCohortRows()));
    document.getElementById("dpsArchetypeSelect").addEventListener("change", () => renderDebutAndDps(computeCohortRows()));
    document.getElementById("downloadMarkdownBtn").addEventListener("click", () => {
      downloadFile(`zzz-da-patch-${state.targetPatch}.md`, document.getElementById("markdownOutput").value, "text/markdown");
    });

    document.getElementById("mdIncludeIntro").addEventListener("change", () => renderMarkdown(computeCohortRows()));
    document.getElementById("mdSortSelect").addEventListener("change", () => renderMarkdown(computeCohortRows()));

    // Calculator
    ["calcBaseHp", "calcMonthlyRate", "calcMonths"].forEach((id) => {
      document.getElementById(id).addEventListener("input", updateCalculator);
    });
    document.getElementById("calcBossPreset").addEventListener("change", (e) => {
      const val = e.target.value;
      if (!val) return;
      if (val.startsWith("boss:")) {
        const id = val.slice(5);
        const row = computeCohortRows().find((r) => r.id === id);
        if (row) {
          document.getElementById("calcBaseHp").value = row.latestHp;
          document.getElementById("calcMonthlyRate").value = row.monthlyRate.toFixed(2);
        }
      } else if (val.startsWith("bench:")) {
        const b = rawData.benchmarks[Number(val.slice(6))];
        if (b) {
          document.getElementById("calcBaseHp").value = 38128032;
          document.getElementById("calcMonthlyRate").value = b.monthlyRatePct.toFixed(2);
        }
      }
      updateCalculator();
    });

    // Sandbox Modal
    const modal = document.getElementById("sandboxModal");
    const openModal = () => {
      const sel = document.getElementById("sbBossSelect");
      sel.innerHTML = `<option value="__new__">+ New Boss...</option>`;
      getMergedBosses().forEach((b) => sel.append(new Option(b.name, b.id)));
      sel.value = rawData.zzzBosses[0].id;
      document.getElementById("sbNewNameWrap").classList.add("hidden");
      modal.classList.remove("hidden");
    };
    const closeModal = () => modal.classList.add("hidden");

    document.getElementById("openSandboxBtn").addEventListener("click", openModal);
    document.getElementById("closeSandboxBtn").addEventListener("click", closeModal);
    document.getElementById("cancelSandboxBtn").addEventListener("click", closeModal);
    document.getElementById("sbBossSelect").addEventListener("change", (e) => {
      document.getElementById("sbNewNameWrap").classList.toggle("hidden", e.target.value !== "__new__");
    });

    document.getElementById("sandboxForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const bossChoice = document.getElementById("sbBossSelect").value;
      const isNew = bossChoice === "__new__";
      const bossName = isNew
        ? document.getElementById("sbNewName").value.trim()
        : getMergedBosses().find((b) => b.id === bossChoice)?.name || bossChoice;
      if (!bossName) return;

      const rawHp = Number(document.getElementById("sbHp").value);
      const mode = document.getElementById("sbInputMode").value;
      const totalHp = mode === "base" ? Math.round(rawHp * (rawData.meta.normalModeHpMultiplier || 8.74)) : Math.round(rawHp);
      const patch = document.getElementById("sbPatch").value.trim();
      const date = document.getElementById("sbDate").value;

      customEntries.push({
        bossId: isNew ? bossName.toLowerCase().replace(/[^a-z0-9]+/g, "-") : bossChoice,
        bossName,
        date,
        patch,
        hp: totalHp
      });
      saveCustomEntries();
      state.targetPatch = patch;
      closeModal();
      renderAll();
      showToast(`Added ${bossName} (${fmtMillions(totalHp)}) to Patch ${patch}!`);
    });

    document.getElementById("clearCustomEntriesBtn").addEventListener("click", () => {
      customEntries = [];
      saveCustomEntries();
      state.targetPatch = rawData.meta.latestPatch;
      closeModal();
      renderAll();
      showToast("Cleared custom browser-local entries.");
    });
  }

  async function init() {
    try {
      const resp = await fetch("./data/powercreep-data.json?v=3", { cache: "no-store" });
      if (resp.ok) rawData = await resp.json();
    } catch {
      // file:// fallback
    }
    if (!rawData && window.__POWERCREEP_DATA__) {
      rawData = window.__POWERCREEP_DATA__;
    }
    if (!rawData) {
      document.body.innerHTML = "<p style='padding:24px;color:#fb7185'>Could not load data/powercreep-data.json or data/powercreep-data.js.</p>";
      return;
    }

    state.targetPatch = rawData.meta.latestPatch || "3.4";
    state.comparePatch = rawData.meta.previousPatch || "3.3";
    applyUrlParams();
    bindEvents();
    renderAll();
  }

  init();
})();
