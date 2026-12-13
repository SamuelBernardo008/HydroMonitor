import { useEffect, useRef } from "react";
import Chart from "chart.js/auto";
import { BarChart3, Radio } from "lucide-react";

const PERIODOS_GRAFICO = [
  { id: "todos", label: "Todos", ms: Infinity },
  { id: "1h", label: "1h", ms: 3600000 },
  { id: "6h", label: "6h", ms: 21600000 },
  { id: "1d", label: "1d", ms: 86400000 },
  { id: "1sem", label: "1sem", ms: 604800000 },
  { id: "1m", label: "1m", ms: 2592000000 },
];

const CHART_PALETTES = {
  dark: {
    border: "#2DF5DC",
    fill: "rgba(25, 195, 255, 0.22)",
    pointBorder: "#00142F",
    legend: "#f5fbff",
    ticks: "#cfe6ff",
    grid: "rgba(150, 215, 255, 0.22)",
  },
  light: {
    border: "#0284c7",
    fill: "rgba(2, 132, 199, 0.16)",
    pointBorder: "#ffffff",
    legend: "#1e293b",
    ticks: "#334155",
    grid: "rgba(15, 23, 42, 0.1)",
  },
  contrast: {
    border: "#00ffff",
    fill: "rgba(0, 255, 255, 0.2)",
    pointBorder: "#000000",
    legend: "#ffffff",
    ticks: "#ffd600",
    grid: "rgba(255, 255, 255, 0.3)",
  },
  comfort: {
    border: "#2a6f63",
    fill: "rgba(42, 111, 99, 0.16)",
    pointBorder: "#f6f1e6",
    legend: "#2b2720",
    ticks: "#5c5446",
    grid: "rgba(92, 84, 70, 0.15)",
  },
};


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

  // --- INICIALIZAÇÃO DO GRÁFICO (Chart.js) ---
  useEffect(() => {
    if (!canvasRef.current) return;
    const initialTheme = localStorage.getItem("hydrosaver-theme") || "dark";
    const palette = CHART_PALETTES[initialTheme] || CHART_PALETTES.dark;

    Chart.getChart(canvasRef.current)?.destroy();
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    chartRef.current = new Chart(canvasRef.current, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: "Distância (cm)",
            data: [],
            borderColor: palette.border,
            backgroundColor: palette.fill,
            pointBackgroundColor: palette.border,
            pointBorderColor: palette.pointBorder,
            fill: true,
            tension: 0.35,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            labels: { color: palette.legend },
          },
        },
        scales: {
          x: {
            ticks: { color: palette.ticks },
            grid: { color: palette.grid },
          },
          y: {
            beginAtZero: true,
            ticks: { color: palette.ticks },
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

  // Atualiza as cores do gráfico quando o tema muda.
  useEffect(() => {
    const chart = chartRef.current;
    const palette = CHART_PALETTES[theme] || CHART_PALETTES.dark;
    if (chart && chart.canvas) {
      chart.data.datasets[0].borderColor = palette.border;
      chart.data.datasets[0].backgroundColor = palette.fill;
      chart.data.datasets[0].pointBackgroundColor = palette.border;
      chart.data.datasets[0].pointBorderColor = palette.pointBorder;
      chart.options.plugins.legend.labels.color = palette.legend;
      chart.options.scales.x.ticks.color = palette.ticks;
      chart.options.scales.x.grid.color = palette.grid;
      chart.options.scales.y.ticks.color = palette.ticks;
      chart.options.scales.y.grid.color = palette.grid;
      chart.update();
    }
  }, [theme]);

  // O filtro atua somente no gráfico; tabela e limite original de 100 leituras permanecem.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart?.canvas) return;
    const periodo = PERIODOS_GRAFICO.find((p) => p.id === periodoGrafico);
    const agora = Date.now();
    const lista = periodoGrafico === "todos" ? historico : historico.filter((row) => {
      const ts = Date.parse(String(row.timestamp || "").replace(" ", "T"));
      return Number.isFinite(ts) && ts <= agora && agora - ts <= periodo.ms;
    });
    chart.data.labels = lista.map((row) => row.timestamp ? row.timestamp.split(" ")[1] || row.timestamp : "");
    chart.data.datasets[0].data = lista.map((row) => row.distancia_cm ?? row.distancia ?? 0);
    chart.update("none");
  }, [historico, periodoGrafico]);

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
          <div className="chart-period-group" role="group" aria-label="Filtrar até 100 leituras por período">
            {PERIODOS_GRAFICO.map((p) => (
              <button key={p.id} type="button"
                className={`chart-period-btn ${periodoGrafico === p.id ? "active" : ""}`}
                aria-pressed={periodoGrafico === p.id}
                onClick={() => setPeriodoGrafico(p.id)}>{p.label}</button>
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
      <div className="chart-container">
        <canvas ref={canvasRef} />
      </div>
    </section>
  );
}
