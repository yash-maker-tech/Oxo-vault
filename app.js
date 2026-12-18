(() => {
  const DAYS_SPAN = 90;
  const SECONDS_PER_DAY = 86400;
  const TOTAL_FILTER_SECONDS = DAYS_SPAN * SECONDS_PER_DAY;
  const AQ_INTERVAL_SEC = 10;
  const AQ_RAMP_SEC = 180; // 3 minutes to reach 100% pure air (score 10.0)
  const AQ_CYCLE_SEC = 600; // 10 minutes before counting restarts

  const state = {
    isOn: false,
    filter1On: true, // KO2 filtration film
    filter2On: true, // Zeolite filtration film
    fans: [100, 100, 100, 100],
    filterLifePct: 99.28,
    tempC: 0.0,
    pressurePa: 0,
    powerW: 0,
    purityPct: 0.0,
    cycleElapsedSec: 0,
    intervalAccumSec: 0,
    tempHistory: [],
    fanAngles: [0, 0, 0, 0],
    aqEntries: []
  };

  const audio = new OxoVaultAudio();

  // DOM references
  const body = document.body;
  const statusBadge = document.getElementById("status-badge");
  const filterLifePctEl = document.getElementById("filter-life-pct");
  const filterLifeDaysEl = document.getElementById("filter-life-days");
  const refillBtn = document.getElementById("refill-filter-btn");
  const fireCautionEl = document.getElementById("fire-caution");
  const powerValueEl = document.getElementById("power-value");
  const pressureValueEl = document.getElementById("pressure-value");
  const tempValueEl = document.getElementById("temp-value");
  const coolingStatusEl = document.getElementById("cooling-status");

  const powerOffBtn = document.getElementById("power-off-btn");
  const powerOnBtn = document.getElementById("power-on-btn");
  const f1OffBtn = document.getElementById("f1-off-btn");
  const f1OnBtn = document.getElementById("f1-on-btn");
  const f2OffBtn = document.getElementById("f2-off-btn");
  const f2OnBtn = document.getElementById("f2-on-btn");

  const svgFilter1 = document.getElementById("svg-filter-1");
  const svgFilter2 = document.getElementById("svg-filter-2");
  const copperCoils = document.getElementById("copper-coils");
  const gaugeNeedle = document.getElementById("gauge-needle");
  const fanBladeGroups = [0, 1, 2, 3].map((i) =>
    document.querySelector(`#svg-fan-${i} .fan-blades`)
  );

  const aqTimerEl = document.getElementById("aq-timer");
  const aqNextEl = document.getElementById("aq-next");
  const aqCurrScoreEl = document.getElementById("aq-curr-score");
  const aqCurrPurityEl = document.getElementById("aq-curr-purity");
  const aqLogEl = document.getElementById("aq-log");

  const tempCanvas = document.getElementById("temp-canvas");
  const tempCtx = tempCanvas.getContext("2d");

  // Bind fan sliders
  [0, 1, 2, 3].forEach((idx) => {
    const slider = document.getElementById(`fan-${idx}`);
    const valEl = document.getElementById(`fan-val-${idx}`);
    slider.addEventListener("input", () => {
      state.fans[idx] = Number(slider.value);
      valEl.textContent = `${state.fans[idx]}%`;
      syncAudioAndAlerts();
    });
  });

  // Main power switches
  powerOnBtn.addEventListener("click", () => setPower(true));
  powerOffBtn.addEventListener("click", () => setPower(false));

  // Filter switches
  f1OnBtn.addEventListener("click", () => setFilter(1, true));
  f1OffBtn.addEventListener("click", () => setFilter(1, false));
  f2OnBtn.addEventListener("click", () => setFilter(2, true));
  f2OffBtn.addEventListener("click", () => setFilter(2, false));

  // Refill button (only visible when 90-day span hits 0%)
  refillBtn.addEventListener("click", () => {
    state.filterLifePct = 100.0;
    refillBtn.classList.add("hidden");
    renderFilterLife();
  });

  function setPower(on) {
    if (state.isOn === on) return;
    state.isOn = on;
    body.classList.toggle("system-on", on);
    body.classList.toggle("system-off", !on);
    powerOnBtn.classList.toggle("active", on);
    powerOffBtn.classList.toggle("active", !on);
    statusBadge.textContent = on ? "ACTIVE" : "STANDBY";

    if (on) {
      audio.init();
      state.cycleElapsedSec = 0;
      state.intervalAccumSec = 0;
      state.purityPct = 21.0;
      state.pressurePa = 101325;
      state.tempC = 24.0;
      state.aqEntries = [];
      renderAqLog();
    } else {
      // Reset everything back to zero when turned OFF
      state.powerW = 0;
      state.pressurePa = 0;
      state.tempC = 0.0;
      state.purityPct = 0.0;
      state.cycleElapsedSec = 0;
      state.intervalAccumSec = 0;
      state.tempHistory = [];
      state.aqEntries = [];
      coolingStatusEl.textContent = "Cooling System: Idle";
      coolingStatusEl.style.color = "#38bdf8";
      copperCoils.style.stroke = "url(#copperGrad)";
      aqTimerEl.textContent = "Cycle: 00:00 / 10:00";
      aqNextEl.textContent = "Next reading: 10s";
      aqCurrScoreEl.textContent = "0 / 10";
      aqCurrPurityEl.textContent = "0%";
      powerValueEl.textContent = "0.0 Watt";
      pressureValueEl.textContent = "0 Pa";
      tempValueEl.textContent = "0.0 °C";
      gaugeNeedle.setAttribute("transform", "rotate(-45 52 170)");
      drawTempGraph();
      renderAqLog();
    }
    syncAudioAndAlerts();
  }

  function setFilter(num, on) {
    if (num === 1) {
      state.filter1On = on;
      f1OnBtn.classList.toggle("active", on);
      f1OffBtn.classList.toggle("active", !on);
      svgFilter1.style.opacity = on ? "1" : "0.22";
    } else {
      state.filter2On = on;
      f2OnBtn.classList.toggle("active", on);
      f2OffBtn.classList.toggle("active", !on);
      svgFilter2.style.opacity = on ? "1" : "0.22";
    }
  }

  function syncAudioAndAlerts() {
    const anyZero = state.fans.some((v) => v === 0);
    fireCautionEl.classList.toggle("hidden", !(state.isOn && anyZero));

    const avgFan = state.fans.reduce((a, b) => a + b, 0) / 4;
    const allMax = state.fans.every((v) => v === 100);
    audio.update(state.isOn, avgFan, allMax);
  }

  function formatMMSS(totalSec) {
    const s = Math.floor(totalSec);
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function renderFilterLife() {
    filterLifePctEl.textContent = `${state.filterLifePct.toFixed(2)}%`;
    const daysLeft = (state.filterLifePct / 100) * DAYS_SPAN;
    filterLifeDaysEl.textContent = `~90 days lifespan · ${daysLeft.toFixed(1)} days remaining`;
    if (state.filterLifePct <= 0) {
      refillBtn.classList.remove("hidden");
    }
  }

  function purityToScore(purityPct) {
    // Maps 21% ambient -> 2.3 score, up to 100% pure O2 -> 10.0 score
    const norm = Math.max(0, Math.min(1, (purityPct - 21) / 79));
    return 2.3 + norm * 7.7;
  }

  function recordAqReading(startSec, endSec) {
    const score = purityToScore(state.purityPct);
    state.aqEntries.push({
      window: `${startSec}-${endSec}s`,
      score: score.toFixed(1),
      purity: state.purityPct.toFixed(1)
    });
    renderAqLog();
  }

  function renderAqLog() {
    if (state.aqEntries.length === 0) {
      aqLogEl.innerHTML = `<li class="aq-empty">${
        state.isOn ? "Sampling first 0-10s window…" : "Turn system ON to begin 10s air quality sampling…"
      }</li>`;
      return;
    }

    const lastIdx = state.aqEntries.length - 1;
    aqLogEl.innerHTML = state.aqEntries
      .map(
        (entry, idx) => `
        <li class="aq-item ${idx === lastIdx ? "latest" : ""}">
          <span>${entry.window}</span>
          <span>${entry.score} / 10</span>
          <span>${entry.purity}%</span>
        </li>`
      )
      .join("");
    aqLogEl.scrollTop = aqLogEl.scrollHeight;
  }

  function drawTempGraph() {
    const w = tempCanvas.width;
    const h = tempCanvas.height;
    tempCtx.clearRect(0, 0, w, h);

    // 4°C - 8°C target cooling band
    const minT = 0;
    const maxT = 45;
    const yForTemp = (t) => h - 18 - ((t - minT) / (maxT - minT)) * (h - 32);

    const y8 = yForTemp(8);
    const y4 = yForTemp(4);
    tempCtx.fillStyle = "rgba(79, 227, 193, 0.10)";
    tempCtx.fillRect(36, y8, w - 46, y4 - y8);

    // Grid lines
    tempCtx.strokeStyle = "rgba(255,255,255,0.08)";
    tempCtx.lineWidth = 1;
    tempCtx.font = "11px Segoe UI, sans-serif";
    tempCtx.fillStyle = "#7f8da3";
    [4, 8, 20, 35].forEach((t) => {
      const y = yForTemp(t);
      tempCtx.beginPath();
      tempCtx.moveTo(36, y);
      tempCtx.lineTo(w - 10, y);
      tempCtx.stroke();
      tempCtx.fillText(`${t}°`, 6, y + 4);
    });

    if (state.tempHistory.length < 2) return;

    tempCtx.beginPath();
    const stepX = (w - 48) / 59;
    state.tempHistory.forEach((t, i) => {
      const x = 38 + i * stepX;
      const y = yForTemp(Math.max(minT, Math.min(maxT, t)));
      if (i === 0) tempCtx.moveTo(x, y);
      else tempCtx.lineTo(x, y);
    });

    const latest = state.tempHistory[state.tempHistory.length - 1];
    tempCtx.strokeStyle = latest > 12 ? "#ff6b6b" : "#4fe3c1";
    tempCtx.lineWidth = 2.2;
    tempCtx.stroke();
  }

  // 1-second simulation tick (everything stays at rest when machine is OFF)
  setInterval(() => {
    if (!state.isOn) return;

    const avgFan = state.fans.reduce((a, b) => a + b, 0) / 4;
    const anyZero = state.fans.some((v) => v === 0);

    // 1. Filter life ticks down over 90-day span
    if (state.filter1On && state.filterLifePct > 0) {
      state.filterLifePct = Math.max(0, state.filterLifePct - (100 / TOTAL_FILTER_SECONDS));
      renderFilterLife();
    }

    // 2. Power consumption (Watt): compressor (~6.5W) + cooling (~1.8W) + 4 fans (up to ~1.8W)
    const fanPower = (avgFan / 100) * 1.8;
    const coolingPower = 1.8;
    const compressorPower = 6.5;
    state.powerW = compressorPower + coolingPower + fanPower;

    // 3. Air Pressure (Pascal): ~165,000 Pa (~165 kPa) needed for Zeolite PSA + KO2 flow
    const targetPressure = 165000 + (Math.random() - 0.5) * 1800;
    state.pressurePa += (targetPressure - state.pressurePa) * 0.35;

    // 4. Temperature (°C): fluctuates 4°C - 8°C when cooling + fans active; rises if any fan = 0
    if (anyZero || avgFan < 25) {
      state.tempC = Math.min(42, state.tempC + (anyZero ? 1.4 : 0.45));
      coolingStatusEl.textContent = "Cooling Warning: Low Airflow";
      coolingStatusEl.style.color = "#ff7878";
      copperCoils.style.stroke = "#ff5c5c";
    } else {
      const targetTemp = 6.0 + Math.sin(Date.now() / 3200) * 1.4 + (Math.random() - 0.5) * 0.9;
      state.tempC += (targetTemp - state.tempC) * 0.35;
      state.tempC = Math.max(4.0, Math.min(8.0, state.tempC));
      coolingStatusEl.textContent = "Cooling System: 4–8°C Active";
      coolingStatusEl.style.color = "#22f3c8";
      copperCoils.style.stroke = "url(#copperGrad)";
    }

    // 5. O2 Purity & 10s Air Quality sampling
    state.cycleElapsedSec += 1;
    state.intervalAccumSec += 1;

    if (state.filter1On && state.filter2On && state.filterLifePct > 0) {
      const progress = Math.min(1, state.cycleElapsedSec / AQ_RAMP_SEC);
      const targetPurity = 21 + progress * 79;
      state.purityPct += (targetPurity - state.purityPct) * 0.35;
      if (progress >= 1) state.purityPct = 100.0;
    } else if (!state.filter1On && !state.filter2On) {
      state.purityPct += (21.0 - state.purityPct) * 0.25;
    } else {
      const cap = state.filter2On ? 52.0 : 38.0;
      state.purityPct += (cap - state.purityPct) * 0.15;
    }

    if (state.intervalAccumSec >= AQ_INTERVAL_SEC) {
      const endSec = Math.round(state.cycleElapsedSec);
      const startSec = Math.max(0, endSec - AQ_INTERVAL_SEC);
      recordAqReading(startSec, endSec);
      state.intervalAccumSec = 0;

      // Restart counting after 10 minutes (600s)
      if (state.cycleElapsedSec >= AQ_CYCLE_SEC) {
        state.cycleElapsedSec = 0;
        state.aqEntries = [];
      }
    }

    aqTimerEl.textContent = `Cycle: ${formatMMSS(state.cycleElapsedSec)} / 10:00`;
    aqNextEl.textContent = `Next reading: ${AQ_INTERVAL_SEC - state.intervalAccumSec}s`;
    aqCurrScoreEl.textContent = `${purityToScore(state.purityPct).toFixed(1)} / 10`;
    aqCurrPurityEl.textContent = `${state.purityPct.toFixed(1)}%`;

    // Update telemetry UI
    powerValueEl.textContent = `${state.powerW.toFixed(1)} Watt`;
    pressureValueEl.textContent = `${Math.round(state.pressurePa).toLocaleString()} Pa`;
    tempValueEl.textContent = `${state.tempC.toFixed(1)} °C`;

    // Compressor gauge needle rotation (pivot at 52, 170)
    const needleDeg = 35 + ((state.pressurePa - 101325) / 70000) * 90;
    gaugeNeedle.setAttribute("transform", `rotate(${needleDeg} 52 170)`);

    // Update temperature graph history only while ON
    state.tempHistory.push(state.tempC);
    if (state.tempHistory.length > 60) state.tempHistory.shift();
    drawTempGraph();
  }, 1000);

  // Smooth 60fps animation for the 4 aluminium fans in the diagram
  function animateFans() {
    if (state.isOn) {
      for (let i = 0; i < 4; i++) {
        const speed = (state.fans[i] / 100) * 16;
        state.fanAngles[i] = (state.fanAngles[i] + speed) % 360;
        fanBladeGroups[i].setAttribute("transform", `rotate(${state.fanAngles[i]})`);
      }
    }
    requestAnimationFrame(animateFans);
  }

  renderFilterLife();
  drawTempGraph();
  requestAnimationFrame(animateFans);
})();
