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
    blindPointBorder: "rgba(244, 114, 182, 0.85)",
    blindLine: "rgba(244, 114, 182, 0.65)",
    zoneBand: "rgba(244, 114, 182, 0.08)",
    zoneLine: "rgba(244, 114, 182, 0.45)",
    zoneLabel: "rgba(251, 207, 232, 0.78)",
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
    blindPointBorder: "rgba(244, 114, 182, 0.8)",
    blindLine: "rgba(244, 114, 182, 0.6)",
    zoneBand: "rgba(244, 114, 182, 0.07)",
    zoneLine: "rgba(244, 114, 182, 0.4)",
    zoneLabel: "rgba(249, 168, 212, 0.78)",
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
    blindPointBorder: "rgba(219, 39, 119, 0.72)",
    blindLine: "rgba(219, 39, 119, 0.52)",
    zoneBand: "rgba(219, 39, 119, 0.06)",
    zoneLine: "rgba(219, 39, 119, 0.36)",
    zoneLabel: "rgba(157, 23, 77, 0.72)",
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
    blindLine: "#ff75b9",
    zoneBand: "rgba(255, 117, 185, 0.12)",
    zoneLine: "rgba(255, 117, 185, 0.85)",
    zoneLabel: "#ff75b9",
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
    blindPointBorder: "rgba(165, 62, 112, 0.78)",
    blindLine: "rgba(165, 62, 112, 0.56)",
    zoneBand: "rgba(165, 62, 112, 0.07)",
    zoneLine: "rgba(165, 62, 112, 0.38)",
    zoneLabel: "rgba(131, 49, 89, 0.78)",
    tooltipBg: "#f6f1e6",
    tooltipBorder: "#cbbda3",
    tooltipTitle: "#2b2720",
    tooltipBody: "#4a4337",
  },
};

const zonaCegaPlugin = {
  id: "zonaCegaPlugin",
  beforeDatasetsDraw(chart, _args, pluginOptions) {
    const { ctx, chartArea, scales } = chart;
    const yScale = scales?.y;
    if (!ctx || !chartArea || !yScale || !pluginOptions?.enabled) return;

    const limiar = pluginOptions.threshold ?? LIMIAR_ZONA_CEGA_CM;
    const yZero = yScale.getPixelForValue(0);
    const yLimit = yScale.getPixelForValue(limiar);

    const bandTop = Math.max(chartArea.top, Math.min(chartArea.bottom, yLimit));
    const bandBottom = Math.max(chartArea.top, Math.min(chartArea.bottom, yZero));

    ctx.save();

    if (bandBottom > bandTop) {
      ctx.fillStyle = pluginOptions.bandColor;
      ctx.fillRect(
        chartArea.left,
        bandTop,
        chartArea.right - chartArea.left,
        bandBottom - bandTop
      );
    }

    if (yLimit >= chartArea.top && yLimit <= chartArea.bottom) {
      ctx.beginPath();
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.15;
      ctx.strokeStyle = pluginOptions.lineColor;
      ctx.moveTo(chartArea.left, yLimit);
      ctx.lineTo(chartArea.right, yLimit);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = pluginOptions.labelColor;
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      const labelY = yLimit - 16 >= chartArea.top ? yLimit - 6 : yLimit + 14;
      ctx.fillText(`Zona cega (< ${limiar} cm)`, chartArea.right - 8, labelY);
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
  

  const listaFiltrada = useMemo(() => {
    const periodo = PERIODOS_GRAFICO.find((p) => p.id === periodoGrafico);
    if (!periodo || periodoGrafico === "todos") return historico;
    const agora = Date.now();
    return historico.filter((row) => {
      const ts = Date.parse(String(row.timestamp || "").replace(" ", "T"));
      return Number.isFinite(ts) && ts <= agora && agora - ts <= periodo.ms;
    });
  }, [historico, periodoGrafico]);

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
            borderWidth: 2.2,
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
            labelColor: palette.zoneLabel,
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

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, []);

  // Sincroniza dados filtrados + tema + estilo sutil dos pontos < 4 cm.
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
    dataset.pointRadius = valores.map((v) => (v < LIMIAR_ZONA_CEGA_CM ? 3.5 : raioNormal));
    dataset.pointHoverRadius = valores.map((v) => (v < LIMIAR_ZONA_CEGA_CM ? 6.5 : 6));
    dataset.pointBorderWidth = valores.map((v) => (v < LIMIAR_ZONA_CEGA_CM ? 1.8 : 1.5));

    chart.options.scales.x.ticks.color = palette.ticks;
    chart.options.scales.x.grid.color = palette.grid;
    chart.options.scales.y.ticks.color = palette.ticks;
    chart.options.scales.y.grid.color = palette.grid;

    chart.options.plugins.zonaCegaPlugin = {
      enabled: true,
      threshold: LIMIAR_ZONA_CEGA_CM,
      bandColor: palette.zoneBand,
      lineColor: palette.zoneLine,
      labelColor: palette.zoneLabel,
    };

    chart.options.plugins.tooltip.backgroundColor = palette.tooltipBg;
    chart.options.plugins.tooltip.borderColor = palette.tooltipBorder;
    chart.options.plugins.tooltip.titleColor = palette.tooltipTitle;
    chart.options.plugins.tooltip.bodyColor = palette.tooltipBody;

    chart.update("none");
  }, [listaFiltrada, theme]);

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
            Zona cega (&lt; 4 cm)
          </span>
        </div>
      </div>

      <div className="chart-container">
        <canvas ref={canvasRef} />
      </div>
    </section>
  );
}