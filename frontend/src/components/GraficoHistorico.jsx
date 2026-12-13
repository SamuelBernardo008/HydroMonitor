import { useEffect, useMemo, useRef } from "react";
import Chart from "chart.js/auto";
import { BarChart3, Radio } from "lucide-react";

const LIMIAR_ZONA_CEGA_CM = 4;

const PERIODOS_GRAFICO = [
  { id: "todos", label: "Todos", ms: Infinity },
  { id: "1h", label: "1h", ms: 3600000 },
  { id: "6h", label: "6h", ms: 21600000 },
  { id: "1d", label: "1d", ms: 86400000 },
  { id: "1sem", label: "1sem", ms: 604800000 },
  { id: "1m", label: "1m", ms: 2592000000 },
];

const CHART_PALETTES = {
  ocean: {
    border: "#2DF5DC",
    fillTop: "rgba(0, 245, 212, 0.26)",
    fillBottom: "rgba(14, 165, 233, 0.02)",
    pointBorder: "#00142F",
    ticks: "#cfe6ff",
    grid: "rgba(150, 215, 255, 0.16)",
    blindPointFill: "#041c48",
    blindPointBorder: "rgba(244, 114, 182, 0.92)",
    blindPulse: "rgba(244, 114, 182, 0.45)",
    blindLine: "rgba(244, 114, 182, 0.72)",
    zoneBand: "rgba(244, 114, 182, 0.10)",
    zoneLine: "rgba(244, 114, 182, 0.78)",
    zoneBadgeBg: "rgba(244, 114, 182, 0.16)",
    zoneBadgeBorder: "rgba(244, 114, 182, 0.55)",
    zoneBadgeText: "#fbcfe8",
    tooltipBg: "rgba(3, 20, 56, 0.94)",
    tooltipBorder: "rgba(0, 245, 212, 0.42)",
    tooltipTitle: "#ffffff",
    tooltipBody: "#d6ecff",
  },
  dark: {
    border: "#38bdf8",
    fillTop: "rgba(56, 189, 248, 0.22)",
    fillBottom: "rgba(56, 189, 248, 0.01)",
    pointBorder: "#0b0e14",
    ticks: "#94a3b8",
    grid: "rgba(148, 163, 184, 0.14)",
    blindPointFill: "#0b0e14",
    blindPointBorder: "rgba(244, 114, 182, 0.88)",
    blindPulse: "rgba(244, 114, 182, 0.42)",
    blindLine: "rgba(244, 114, 182, 0.68)",
    zoneBand: "rgba(244, 114, 182, 0.08)",
    zoneLine: "rgba(244, 114, 182, 0.72)",
    zoneBadgeBg: "rgba(244, 114, 182, 0.15)",
    zoneBadgeBorder: "rgba(244, 114, 182, 0.5)",
    zoneBadgeText: "#f9a8d4",
    tooltipBg: "rgba(18, 23, 34, 0.96)",
    tooltipBorder: "rgba(56, 189, 248, 0.35)",
    tooltipTitle: "#f1f5f9",
    tooltipBody: "#cbd5e1",
  },
  light: {
    border: "#0284c7",
    fillTop: "rgba(2, 132, 199, 0.18)",
    fillBottom: "rgba(2, 132, 199, 0.01)",
    pointBorder: "#ffffff",
    ticks: "#334155",
    grid: "rgba(15, 23, 42, 0.09)",
    blindPointFill: "#ffffff",
    blindPointBorder: "rgba(219, 39, 119, 0.82)",
    blindPulse: "rgba(219, 39, 119, 0.32)",
    blindLine: "rgba(219, 39, 119, 0.6)",
    zoneBand: "rgba(219, 39, 119, 0.07)",
    zoneLine: "rgba(219, 39, 119, 0.65)",
    zoneBadgeBg: "rgba(219, 39, 119, 0.10)",
    zoneBadgeBorder: "rgba(219, 39, 119, 0.4)",
    zoneBadgeText: "#9d174d",
    tooltipBg: "rgba(255, 255, 255, 0.96)",
    tooltipBorder: "#bae6fd",
    tooltipTitle: "#0f172a",
    tooltipBody: "#334155",
  },
  contrast: {
    border: "#00ffff",
    fillTop: "rgba(0, 255, 255, 0.20)",
    fillBottom: "rgba(0, 255, 255, 0.03)",
    pointBorder: "#000000",
    ticks: "#ffd600",
    grid: "rgba(255, 255, 255, 0.28)",
    blindPointFill: "#000000",
    blindPointBorder: "#ff75b9",
    blindPulse: "rgba(255, 117, 185, 0.45)",
    blindLine: "#ff75b9",
    zoneBand: "rgba(255, 117, 185, 0.14)",
    zoneLine: "#ff75b9",
    zoneBadgeBg: "#000000",
    zoneBadgeBorder: "#ff75b9",
    zoneBadgeText: "#ff75b9",
    tooltipBg: "#000000",
    tooltipBorder: "#00ffff",
    tooltipTitle: "#ffffff",
    tooltipBody: "#e2e8f0",
  },
  comfort: {
    border: "#2a6f63",
    fillTop: "rgba(42, 111, 99, 0.18)",
    fillBottom: "rgba(42, 111, 99, 0.02)",
    pointBorder: "#f6f1e6",
    ticks: "#5c5446",
    grid: "rgba(92, 84, 70, 0.14)",
    blindPointFill: "#f6f1e6",
    blindPointBorder: "rgba(165, 62, 112, 0.85)",
    blindPulse: "rgba(165, 62, 112, 0.34)",
    blindLine: "rgba(165, 62, 112, 0.62)",
    zoneBand: "rgba(165, 62, 112, 0.08)",
    zoneLine: "rgba(165, 62, 112, 0.65)",
    zoneBadgeBg: "rgba(165, 62, 112, 0.12)",
    zoneBadgeBorder: "rgba(165, 62, 112, 0.42)",
    zoneBadgeText: "#833159",
    tooltipBg: "#f6f1e6",
    tooltipBorder: "#cbbda3",
    tooltipTitle: "#2b2720",
    tooltipBody: "#4a4337",
  },
};

const zonaCegaPlugin = {
  id: "zonaCegaPlugin",

  // 1. Faixa sombreada fica atrás da linha para não lavar as cores do gráfico
  beforeDatasetsDraw(chart, _args, pluginOptions) {
    const { ctx, chartArea, scales } = chart;
    const yScale = scales?.y;
    if (!ctx || !chartArea || !yScale || !pluginOptions?.enabled) return;

    const limiar = pluginOptions.threshold ?? LIMIAR_ZONA_CEGA_CM;
    const yZero = yScale.getPixelForValue(0);
    const yLimit = yScale.getPixelForValue(limiar);

    const bandTop = Math.max(chartArea.top, Math.min(chartArea.bottom, yLimit));
    const bandBottom = Math.max(chartArea.top, Math.min(chartArea.bottom, yZero));

    if (bandBottom > bandTop) {
      ctx.save();
      ctx.fillStyle = pluginOptions.bandColor;
      ctx.fillRect(
        chartArea.left,
        bandTop,
        chartArea.right - chartArea.left,
        bandBottom - bandTop
      );
      ctx.restore();
    }
  },

  // 2. Linha tracejada de limite (4 cm) e pulso nos pontos críticos, sem caixa cobrindo o gráfico
  afterDatasetsDraw(chart, _args, pluginOptions) {
    const { ctx, chartArea, scales } = chart;
    const yScale = scales?.y;
    if (!ctx || !chartArea || !yScale || !pluginOptions?.enabled) return;

    const limiar = pluginOptions.threshold ?? LIMIAR_ZONA_CEGA_CM;
    const yLimit = yScale.getPixelForValue(limiar);
    const pulsePhase = pluginOptions.pulsePhase ?? 0;
    const dashOffset = pluginOptions.dashOffset ?? 0;

    ctx.save();

    // Pulso visual sutil nos pontos que entraram na zona cega (< 4 cm)
    const meta = chart.getDatasetMeta(0);
    const valores = chart.data?.datasets?.[0]?.data || [];
    if (meta?.data?.length && pulsePhase > 0) {
      meta.data.forEach((pointEl, idx) => {
        const val = valores[idx];
        if (!Number.isFinite(val) || val >= limiar) return;
        const { x, y } = pointEl.getProps(["x", "y"], true);
        if (
          x < chartArea.left ||
          x > chartArea.right ||
          y < chartArea.top ||
          y > chartArea.bottom
        ) {
          return;
        }
        const radius = 4 + pulsePhase * 6.5;
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = pluginOptions.pulseColor;
        ctx.globalAlpha = Math.max(0, (1 - pulsePhase) * 0.75);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      });
    }

    // Linha tracejada da Zona Cega (sem rótulo flutuante tampando os pontos)
    if (yLimit >= chartArea.top && yLimit <= chartArea.bottom) {
      ctx.beginPath();
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -dashOffset;
      ctx.lineWidth = 1.35;
      ctx.strokeStyle = pluginOptions.lineColor;
      ctx.moveTo(chartArea.left, yLimit);
      ctx.lineTo(chartArea.right, yLimit);
      ctx.stroke();
    }

    ctx.restore();
  },
};

function obterDistancia(row) {
  const valor = Number(row?.distancia_cm ?? row?.distancia);
  return Number.isFinite(valor) ? valor : 0;
}

export default function GraficoHistorico({
  periodoGrafico,
  setPeriodoGrafico,
  dispositivoAtivo,
  setDrawerAberto,
  historico,
  theme,
}) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const paletteRef = useRef(CHART_PALETTES[theme] || CHART_PALETTES.ocean);
  const contextoAnteriorRef = useRef({
    periodo: periodoGrafico,
    deviceId: dispositivoAtivo?.id ?? null,
    tinhaDados: false,
  });

  const paletteAtual = CHART_PALETTES[theme] || CHART_PALETTES.ocean;

  const listaFiltrada = useMemo(() => {
    const periodo = PERIODOS_GRAFICO.find((p) => p.id === periodoGrafico);
    if (!periodo || periodoGrafico === "todos") return historico;
    const agora = Date.now();
    return historico.filter((row) => {
      const ts = Date.parse(String(row.timestamp || "").replace(" ", "T"));
      return Number.isFinite(ts) && ts <= agora && agora - ts <= periodo.ms;
    });
  }, [historico, periodoGrafico]);

  const totalZonaCega = useMemo(
    () => listaFiltrada.filter((row) => obterDistancia(row) < LIMIAR_ZONA_CEGA_CM).length,
    [listaFiltrada]
  );

  // --- INICIALIZAÇÃO DO GRÁFICO (Chart.js) ---
  useEffect(() => {
    if (!canvasRef.current) return;
    const initialTheme = localStorage.getItem("hydrosaver-theme") || "dark";
    const palette = CHART_PALETTES[initialTheme] || CHART_PALETTES.ocean;
    paletteRef.current = palette;

    Chart.getChart(canvasRef.current)?.destroy();
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    chartRef.current = new Chart(canvasRef.current, {
      type: "line",
      plugins: [zonaCegaPlugin],
      data: {
        labels: [],
        datasets: [
          {
            label: "Distância (cm)",
            data: [],
            borderColor: palette.border,
            borderWidth: 2.3,
            backgroundColor: (context) => {
              const { ctx, chartArea } = context.chart;
              const p = paletteRef.current;
              if (!chartArea) return p.fillTop;
              const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
              gradient.addColorStop(0, p.fillTop);
              gradient.addColorStop(1, p.fillBottom);
              return gradient;
            },
            pointBackgroundColor: palette.border,
            pointBorderColor: palette.pointBorder,
            pointRadius: 3,
            pointHoverRadius: 6,
            pointHitRadius: 10,
            pointBorderWidth: 1.5,
            fill: true,
            tension: 0.35,
            segment: {
              borderColor: (ctx) => {
                const y0 = ctx.p0?.parsed?.y;
                const y1 = ctx.p1?.parsed?.y;
                if (
                  (Number.isFinite(y0) && y0 < LIMIAR_ZONA_CEGA_CM) ||
                  (Number.isFinite(y1) && y1 < LIMIAR_ZONA_CEGA_CM)
                ) {
                  return paletteRef.current.blindLine;
                }
                return undefined;
              },
              borderDash: (ctx) => {
                const y0 = ctx.p0?.parsed?.y;
                const y1 = ctx.p1?.parsed?.y;
                if (
                  (Number.isFinite(y0) && y0 < LIMIAR_ZONA_CEGA_CM) ||
                  (Number.isFinite(y1) && y1 < LIMIAR_ZONA_CEGA_CM)
                ) {
                  return [4, 4];
                }
                return undefined;
              },
            },
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: {
          duration: 620,
          easing: "easeOutQuart",
        },
        animations: {
          y: {
            duration: 620,
            easing: "easeOutQuart",
          },
        },
        interaction: {
          mode: "nearest",
          intersect: true,
        },
        plugins: {
          legend: {
            display: false,
          },
          zonaCegaPlugin: {
            enabled: true,
            threshold: LIMIAR_ZONA_CEGA_CM,
            bandColor: palette.zoneBand,
            lineColor: palette.zoneLine,
            pulseColor: palette.blindPulse,
            dashOffset: 0,
            pulsePhase: 0,
          },
          tooltip: {
            mode: "nearest",
            intersect: true,
            backgroundColor: palette.tooltipBg,
            borderColor: palette.tooltipBorder,
            borderWidth: 1,
            titleColor: palette.tooltipTitle,
            bodyColor: palette.tooltipBody,
            padding: 11,
            cornerRadius: 12,
            displayColors: true,
            callbacks: {
              label: (ctx) => {
                const val = ctx.parsed?.y;
                if (!Number.isFinite(val)) return " Sem leitura";
                return ` Distância: ${val.toFixed(1)} cm`;
              },
              afterLabel: (ctx) => {
                const val = ctx.parsed?.y;
                if (!Number.isFinite(val) || val >= LIMIAR_ZONA_CEGA_CM) return "";
                if (val <= 0) {
                  return "Leitura zerada — possível falha ou obstrução";
                }
                return "Zona cega (< 4 cm) — possível imprecisão do sensor";
              },
            },
          },
        },
        scales: {
          x: {
            ticks: { color: palette.ticks },
            grid: { color: palette.grid },
          },
          y: {
            beginAtZero: true,
            suggestedMax: 8,
            ticks: {
              color: palette.ticks,
              callback: (value) => `${value} cm`,
            },
            grid: { color: palette.grid },
          },
        },
      },
    });

    // Animação contínua leve da linha da zona cega e do pulso nos pontos < 4 cm
    let rafId = null;
    let ultimoFrame = 0;
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const animarSobreposicao = (timestamp) => {
      const chart = chartRef.current;
      if (chart && !document.hidden && timestamp - ultimoFrame >= 33) {
        ultimoFrame = timestamp;
        const pluginOpts = chart.options?.plugins?.zonaCegaPlugin;
        if (pluginOpts?.enabled) {
          pluginOpts.dashOffset = (timestamp * 0.018) % 22;
          pluginOpts.pulsePhase = (timestamp % 2000) / 2000;
          chart.draw();
        }
      }
      rafId = requestAnimationFrame(animarSobreposicao);
    };

    if (!prefersReducedMotion) {
      rafId = requestAnimationFrame(animarSobreposicao);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, []);

  // Sincroniza dados filtrados + tema + estilo dos pontos < 4 cm.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart?.canvas) return;

    const palette = CHART_PALETTES[theme] || CHART_PALETTES.ocean;
    paletteRef.current = palette;

    const labels = listaFiltrada.map((row) =>
      row.timestamp ? row.timestamp.split(" ")[1] || row.timestamp : ""
    );
    const valores = listaFiltrada.map((row) => obterDistancia(row));
    const raioNormal = listaFiltrada.length > 45 ? 2.4 : 3;

    const dataset = chart.data.datasets[0];
    chart.data.labels = labels;
    dataset.data = valores;
    dataset.borderColor = palette.border;
    dataset.pointBackgroundColor = valores.map((v) =>
      v < LIMIAR_ZONA_CEGA_CM ? palette.blindPointFill : palette.border
    );
    dataset.pointBorderColor = valores.map((v) =>
      v < LIMIAR_ZONA_CEGA_CM ? palette.blindPointBorder : palette.pointBorder
    );
    dataset.pointRadius = valores.map((v) => (v < LIMIAR_ZONA_CEGA_CM ? 3.6 : raioNormal));
    dataset.pointHoverRadius = valores.map((v) => (v < LIMIAR_ZONA_CEGA_CM ? 6.5 : 6));
    dataset.pointBorderWidth = valores.map((v) => (v < LIMIAR_ZONA_CEGA_CM ? 1.9 : 1.5));

    chart.options.scales.x.ticks.color = palette.ticks;
    chart.options.scales.x.grid.color = palette.grid;
    chart.options.scales.y.ticks.color = palette.ticks;
    chart.options.scales.y.grid.color = palette.grid;

    const prevPlugin = chart.options.plugins.zonaCegaPlugin || {};
    chart.options.plugins.zonaCegaPlugin = {
      ...prevPlugin,
      enabled: true,
      threshold: LIMIAR_ZONA_CEGA_CM,
      bandColor: palette.zoneBand,
      lineColor: palette.zoneLine,
      pulseColor: palette.blindPulse,
    };

    chart.options.plugins.tooltip.backgroundColor = palette.tooltipBg;
    chart.options.plugins.tooltip.borderColor = palette.tooltipBorder;
    chart.options.plugins.tooltip.titleColor = palette.tooltipTitle;
    chart.options.plugins.tooltip.bodyColor = palette.tooltipBody;

    const anterior = contextoAnteriorRef.current;
    const deviceIdAtual = dispositivoAtivo?.id ?? null;
    const mudouContexto =
      anterior.periodo !== periodoGrafico ||
      anterior.deviceId !== deviceIdAtual ||
      (!anterior.tinhaDados && valores.length > 0);

    contextoAnteriorRef.current = {
      periodo: periodoGrafico,
      deviceId: deviceIdAtual,
      tinhaDados: valores.length > 0,
    };

    chart.update(mudouContexto ? undefined : "none");
  }, [listaFiltrada, theme, periodoGrafico, dispositivoAtivo?.id]);

  return (
    <section className="card chart-card">
      <div className="chart-header">
        <div className="chart-title-group">
          <span className="chart-title-badge" aria-hidden="true">
            <BarChart3 size={18} />
          </span>
          <div>
            <h2>Histórico da distância</h2>
            <p className="chart-subtitle">
              Acompanhe a variação da distância ao longo do tempo
            </p>
          </div>
        </div>
        <div className="chart-controls">
          <div
            className="chart-period-group"
            role="group"
            aria-label="Filtrar até 100 leituras por período"
          >
            {PERIODOS_GRAFICO.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`chart-period-btn ${periodoGrafico === p.id ? "active" : ""}`}
                aria-pressed={periodoGrafico === p.id}
                onClick={() => setPeriodoGrafico(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`active-device-pill ${dispositivoAtivo ? "" : "offline"}`}
            onClick={() => setDrawerAberto(true)}
          >
            <Radio size={14} />
            <span>
              {dispositivoAtivo
                ? `Conectado: ${dispositivoAtivo.nome}`
                : "Nenhum dispositivo conectado"}
            </span>
          </button>
        </div>
      </div>

      <div className="chart-legend-bar">
        <div className="chart-legend-items">
          <span className="chart-legend-item">
            <span className="chart-legend-dot normal" aria-hidden="true" />
            Distância (cm)
          </span>
          <span className="chart-legend-item">
            <span className="chart-legend-dot blindzone" aria-hidden="true" />
            <span>Zona cega (&lt; 4 cm)</span>
            {totalZonaCega > 0 && (
              <span
                style={{
                  marginLeft: "2px",
                  padding: "1px 7px",
                  borderRadius: "999px",
                  fontSize: "0.7rem",
                  fontFamily: '"JetBrains Mono", monospace',
                  background: paletteAtual.zoneBadgeBg,
                  border: `1px solid ${paletteAtual.zoneBadgeBorder}`,
                  color: paletteAtual.zoneBadgeText,
                }}
              >
                {totalZonaCega} {totalZonaCega === 1 ? "leitura" : "leituras"}
              </span>
            )}
          </span>
        </div>
      </div>

      <div className="chart-container">
        <canvas ref={canvasRef} />
      </div>
    </section>
  );
}