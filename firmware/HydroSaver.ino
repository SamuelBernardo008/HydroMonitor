// HydroSaver - firmware consolidado em um unico sketch Arduino (.ino).
// Etapa 8: protocolo ACK completo (MUTE, SERVO e PROFUNDIDADE) + redundancia na telemetria.
#include <Arduino.h>

// ============================================================================
// 1. CONFIGURACOES - altere o ID e a rede de cada dispositivo
// ============================================================================
// Altere somente este identificador para cada HydroSaver.
#define HYDROSAVER_DEVICE_ID "HS-001"
// 0: simulacao em broker publico, sem credenciais. 1: broker TLS privado.
#define HYDROSAVER_MQTT_TLS 0
namespace Config {
constexpr char SSID[] = "Wokwi-GUEST";
constexpr char WIFI_PASSWORD[] = "";
constexpr char MQTT_SERVER[] = "broker.emqx.io";
constexpr int MQTT_PORT = HYDROSAVER_MQTT_TLS ? 8883 : 1883;
// Preencher apenas na configuracao de um broker privado. Nunca versionar senhas reais.
constexpr char MQTT_USERNAME[] = "";
constexpr char MQTT_PASSWORD[] = "";
// Certificado CA do broker (PEM completo). Obrigatorio quando TLS = 1.
constexpr char MQTT_CA_CERT[] = "";
constexpr char NTP_SERVER[] = "pool.ntp.org";
constexpr char DEVICE_ID[] = HYDROSAVER_DEVICE_ID;
constexpr char TOPICO_TELEMETRIA[] = "hydromonitor/" HYDROSAVER_DEVICE_ID "/dados";
constexpr char TOPICO_COMANDOS[] = "hydromonitor/" HYDROSAVER_DEVICE_ID "/comandos";
constexpr char TOPICO_ACK[] = "hydromonitor/" HYDROSAVER_DEVICE_ID "/ack";
constexpr int TRIG = 12, ECHO = 13;
constexpr int LED_R = 14, LED_G = 18, LED_Y = 19, LED_BRANCO = 5;
constexpr int SERVO_PIN = 21, BUZZER_PIN = 4;
constexpr int BTN_MUTE = 23, BTN_SERVO = 22, LDR_PIN = 35;
constexpr float DIST_CHEIO_CM = 4.0f;
constexpr float PROFUNDIDADE_PADRAO_CM = 28.0f;
constexpr float PROFUNDIDADE_MIN_CM = 10.0f;
constexpr float PROFUNDIDADE_MAX_CM = 380.0f;
constexpr int LIMIAR_LUZ = 200;
constexpr float HISTERESE_NIVEL_FRACAO = 0.02f; // 2 pontos percentuais
constexpr float DIST_SAIDA_PROTECAO_CM = DIST_CHEIO_CM + 1.0f;
constexpr unsigned int CICLOS_SAIDA_PROTECAO = 3;
constexpr int ANGULO_SAIDA_ABERTA = 0, ANGULO_SAIDA_FECHADA = 90;
constexpr unsigned long INTERVALO_TELEMETRIA_MS = 1000;
constexpr unsigned long SERIAL_BAUD = 115200;
}

// ============================================================================
// 2. BIBLIOTECAS
// ============================================================================
#include <ESP32Servo.h>
#include <Preferences.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <cstring>
#include <cstdlib>
#include <cmath>
#if HYDROSAVER_MQTT_TLS
#include <WiFiClientSecure.h>
#include <time.h>
#endif

// ============================================================================
// 3. DECLARACOES DAS FUNCOES
// ============================================================================
namespace Sensors {
void begin();
void inicializarDistancia(float profundidade);
int lerLuz();
float lerDistancia(float profundidade);
bool leituraValida();
bool protecaoAtiva();
int classificarNivel(float dist, float profundidadeCaixaCm);
}

namespace Actuators {
void begin();
void atualizarLuz(int leituraLDR);
void lerBotaoMute();
void atualizarNivel(int nivelAtual);
void atualizarProtecao(bool protecao, bool sensorValido);
void lerBotaoServo(int nivelAtual);
void atualizarAlarme(int nivelAtual);
int atualizarValvula(int nivelAtual);
void silenciar();
bool alternarServoRemoto();
bool alarmeSilenciadoAtual();
bool modoManualAtual();
}

namespace Calibration {
void begin();
float profundidade();
bool aplicarProfundidade(float novaProfundidade);
}

namespace Connectivity {
void begin();
void processar();
void confirmarProcessamento();
bool obterAckRecenteParaTelemetria(char* idOut, size_t idLen, const char*& statusOut);
// Retorna se a leitura entrou na fila, nao se chegou ao broker.
bool publicarTelemetria(const char* payload);
}

namespace Telemetry {
void publicarSeNecessario(float dist, int leituraLDR, int nivelAtual,
                         bool alarmeSilenciado, bool controleManualAtivo,
                         int anguloAlvo, float profundidadeCaixaCm,
                         bool sensorValido, bool protecaoAtiva);
}

void setup();
void loop();

// ============================================================================
// 4. SENSORES - ultrassonico, LDR, histerese e protecao
// ============================================================================
namespace Sensors {
using namespace Config;
namespace {
bool valida = false;
bool protecao = false;
unsigned int ciclosSeguros = 0;
int ultimoNivel = 0;
float ultimaProfundidade = 0;
int classificarBruto(float dist, float profundidade);
int classificarBruto(float dist, float profundidade) {
  if (!std::isfinite(dist) || !std::isfinite(profundidade) ||
      profundidade < PROFUNDIDADE_MIN_CM || profundidade > PROFUNDIDADE_MAX_CM) return 0;
  const float faixa = profundidade - DIST_CHEIO_CM;
  const float margem = faixa * 0.25f > 15.0f ? faixa * 0.25f : 15.0f;
  const float maximo = profundidade + margem < 400.0f ? profundidade + margem : 400.0f;
  if (dist <= 0 || dist > maximo) return 0;
  if (dist <= DIST_CHEIO_CM + faixa * 0.33f) return 1;
  if (dist <= DIST_CHEIO_CM + faixa * 0.70f) return 2;
  return 3;
}
}
void begin() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
}
void inicializarDistancia(float) { valida = false; protecao = false; ciclosSeguros = 0; ultimoNivel = 0; ultimaProfundidade = 0; }
bool leituraValida() { return valida; }
bool protecaoAtiva() { return protecao; }
int lerLuz() { return analogRead(LDR_PIN); }
float lerDistancia(float profundidade) {
  // Leitura do Sensor Ultrassonico (mediana de 5 leituras)
  float leituras[5];
  int leiturasValidas = 0;
  int ecosMuitoCurtos = 0;
  for (int i = 0; i < 5; i++) {
    digitalWrite(TRIG, LOW);
    delayMicroseconds(2);
    digitalWrite(TRIG, HIGH);
    delayMicroseconds(10);
    digitalWrite(TRIG, LOW);

    // Timeout de 30.000 us cobre ate ~500 cm (atende caixas grandes ate 380 cm)
    long duracao = pulseIn(ECHO, HIGH, 30000);
    float d = (duracao > 0) ? (duracao * 0.0343) / 2.0 : 0.0;
    // Tolerancia de meia casa decimal no limite inferior (telemetria em 0,1 cm).
    // Ex.: 116 us = 1,9894 cm, que deve ser apresentado como 2,0 cm.
    // Nao aceita ausencia de eco nem distancias efetivamente abaixo do limite.
    constexpr float DIST_MIN_CM = 2.0f;
    constexpr float TOLERANCIA_CM = 0.05f;
    if (duracao > 0 && d < DIST_MIN_CM - TOLERANCIA_CM) ++ecosMuitoCurtos;
    if (duracao > 0 && d >= DIST_MIN_CM - TOLERANCIA_CM && d <= 400.0f) {
      leituras[leiturasValidas++] = d < DIST_MIN_CM ? DIST_MIN_CM : d;
    }
    delay(15);
  }

  // Nao reutiliza a ultima distancia como se fosse uma nova medicao.
  // Menos de tres ecos aceitos: falha; nao libera uma protecao ja ativa.
  valida = leiturasValidas >= 3;
  if (!valida) {
    ciclosSeguros = 0;
    // Ecos curtos repetidos podem indicar agua na zona cega: proteger sem publicar distancia ficticia.
    if (ecosMuitoCurtos >= 3) protecao = true;
    return 0.0f; // sentinela legada, nunca representa nivel vazio
  }
  for (int i = 0; i < leiturasValidas - 1; ++i) {
    for (int j = i + 1; j < leiturasValidas; ++j) {
      if (leituras[j] < leituras[i]) {
        float tmp = leituras[i]; leituras[i] = leituras[j]; leituras[j] = tmp;
      }
    }
  }
  // A resolucao transmitida e 0,1 cm: use a mesma para o limite de 4 cm.
  float dist = roundf(leituras[leiturasValidas / 2] * 10.0f) / 10.0f;
  if (classificarBruto(dist, profundidade) == 0) {
    valida = false;
    ciclosSeguros = 0;
    return 0.0f;
  }
  if (dist < DIST_CHEIO_CM) {
    protecao = true;
    ciclosSeguros = 0;
  } else if (protecao && dist >= DIST_SAIDA_PROTECAO_CM) {
    if (++ciclosSeguros >= CICLOS_SAIDA_PROTECAO) {
      protecao = false;
      ciclosSeguros = 0;
    }
  } else {
    ciclosSeguros = 0;
  }
  return dist;
}

int classificarNivel(float dist, float profundidadeCaixaCm) {
  const int bruto = classificarBruto(dist, profundidadeCaixaCm);
  if (bruto == 0 || ultimoNivel == 0 || profundidadeCaixaCm != ultimaProfundidade) {
    ultimoNivel = bruto;
    ultimaProfundidade = profundidadeCaixaCm;
    return bruto;
  }
  const float faixa = profundidadeCaixaCm - DIST_CHEIO_CM;
  const float margem = faixa * HISTERESE_NIVEL_FRACAO;
  const float cheio = DIST_CHEIO_CM + faixa * 0.33f;
  const float medio = DIST_CHEIO_CM + faixa * 0.70f;
  // Mantem a classe anterior dentro da faixa morta; saltos grandes continuam imediatos.
  if (ultimoNivel == 1) {
    if (dist > medio + margem) ultimoNivel = 3;
    else if (dist > cheio + margem) ultimoNivel = 2;
  } else if (ultimoNivel == 2) {
    if (dist < cheio - margem) ultimoNivel = 1;
    else if (dist > medio + margem) ultimoNivel = 3;
  } else {
    if (dist < cheio - margem) ultimoNivel = 1;
    else if (dist < medio - margem) ultimoNivel = 2;
  }
  return ultimoNivel;
}
}

// ============================================================================
// 5. ATUADORES - servo, LEDs, buzzer e botoes
// ============================================================================
namespace Actuators {
using namespace Config;
namespace {
Servo meuServo;
bool alarmeSilenciado = false;
bool controleManualAtivo = false;
bool posicaoServoManual = false;
// Registra bordas mesmo enquanto o loop aguarda o ultrassonico.
struct Botao {
  volatile bool pendente = false;
  bool temUltimo = false;
  TickType_t ultimo = 0;
};
Botao botaoMute, botaoServo;
portMUX_TYPE botaoMux = portMUX_INITIALIZER_UNLOCKED;
void IRAM_ATTR registrarClique(Botao& botao);
void IRAM_ATTR cliqueMute();
void IRAM_ATTR cliqueServo();
bool consumirClique(Botao& botao);

void IRAM_ATTR registrarClique(Botao& botao) {
  const TickType_t agora = xTaskGetTickCountFromISR();
  portENTER_CRITICAL_ISR(&botaoMux);
  if (!botao.temUltimo || agora - botao.ultimo >= pdMS_TO_TICKS(50)) {
    botao.ultimo = agora;
    botao.temUltimo = true;
    botao.pendente = true;
  }
  portEXIT_CRITICAL_ISR(&botaoMux);
}
void IRAM_ATTR cliqueMute() { registrarClique(botaoMute); }
void IRAM_ATTR cliqueServo() { registrarClique(botaoServo); }
bool consumirClique(Botao& botao) {
  portENTER_CRITICAL(&botaoMux);
  const bool pendente = botao.pendente;
  botao.pendente = false;
  portEXIT_CRITICAL(&botaoMux);
  return pendente;
}
int nivelAnterior = -1;
int anguloServoAnterior = -1;
bool protecaoAtiva = false;
bool sensorValido = false;
// Convencao existente: 0° em nivel cheio, 90° em nivel critico.
// Confirmar no mecanismo fisico se 0° abre a saida antes de ligar agua.

}
void begin() {
  pinMode(LED_R, OUTPUT);
  pinMode(LED_G, OUTPUT);
  pinMode(LED_Y, OUTPUT);
  pinMode(LED_BRANCO, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  pinMode(BTN_MUTE, INPUT_PULLUP);
  pinMode(BTN_SERVO, INPUT_PULLUP);

  meuServo.attach(SERVO_PIN);
  meuServo.write(ANGULO_SAIDA_FECHADA);
  anguloServoAnterior = ANGULO_SAIDA_FECHADA;
  attachInterrupt(digitalPinToInterrupt(BTN_MUTE), cliqueMute, FALLING);
  attachInterrupt(digitalPinToInterrupt(BTN_SERVO), cliqueServo, FALLING);
}
void atualizarLuz(int leituraLDR) {
  digitalWrite(LED_BRANCO, leituraLDR > LIMIAR_LUZ ? HIGH : LOW);
}
void lerBotaoMute() {
  if (consumirClique(botaoMute)) {
    alarmeSilenciado = true;
    Serial.println("[BOTAO] MUTE: clique recebido.");
  }
}
void atualizarNivel(int nivelAtual) {
  if (nivelAtual != nivelAnterior && nivelAtual != 0) {
    controleManualAtivo = false;
    if (nivelAtual != 3) {
      alarmeSilenciado = false;
    }
    nivelAnterior = nivelAtual;
  }
}
void atualizarProtecao(bool protecao, bool valido) {
  if ((protecaoAtiva || !sensorValido) && !protecao && valido) {
    consumirClique(botaoServo);
  }
  protecaoAtiva = protecao;
  sensorValido = valido;
  if (protecaoAtiva || !sensorValido) controleManualAtivo = false;
}
void lerBotaoServo(int nivelAtual) {
  if (!consumirClique(botaoServo)) return;
  if (protecaoAtiva || !sensorValido) {
    Serial.println("[BOTAO] SERVO bloqueado: protecao ou falha de leitura.");
    return;
  }
  if (!controleManualAtivo) {
    controleManualAtivo = true;
    posicaoServoManual = (nivelAtual == 3);
  } else {
    posicaoServoManual = !posicaoServoManual;
  }
  Serial.println("[BOTAO] SERVO: clique aceito.");
}
void atualizarAlarme(int nivelAtual) {
  if (nivelAtual == 1) {
    digitalWrite(LED_G, HIGH);
    digitalWrite(LED_Y, LOW);
    digitalWrite(LED_R, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  } else if (nivelAtual == 2) {
    digitalWrite(LED_G, LOW);
    digitalWrite(LED_Y, HIGH);
    digitalWrite(LED_R, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  } else if (nivelAtual == 3) {
    digitalWrite(LED_G, LOW);
    digitalWrite(LED_Y, LOW);
    digitalWrite(LED_R, HIGH);
    digitalWrite(BUZZER_PIN, !alarmeSilenciado ? HIGH : LOW);
  } else {
    digitalWrite(LED_G, LOW);
    digitalWrite(LED_Y, LOW);
    digitalWrite(LED_R, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  }
}
int atualizarValvula(int nivelAtual) {
  int anguloAlvo = controleManualAtivo ? (posicaoServoManual ? ANGULO_SAIDA_ABERTA : ANGULO_SAIDA_FECHADA) : (nivelAtual == 3 ? ANGULO_SAIDA_FECHADA : ANGULO_SAIDA_ABERTA);

  // Protecao tem precedencia sobre modo manual, inclusive sem internet.
  // Falha sem protecao previa: mantem ultimo angulo comandado, sem inventar nivel.
  if (protecaoAtiva) anguloAlvo = ANGULO_SAIDA_ABERTA;
  else if (!sensorValido) anguloAlvo = anguloServoAnterior;
  if (anguloAlvo != anguloServoAnterior) {
    meuServo.write(anguloAlvo);

    digitalWrite(BUZZER_PIN, HIGH);
    delay(80);
    if (nivelAtual != 3 || alarmeSilenciado) {
      digitalWrite(BUZZER_PIN, LOW);
    }
    anguloServoAnterior = anguloAlvo;
  }

  return anguloAlvo;
}
void silenciar() { alarmeSilenciado = true; }
bool alternarServoRemoto() {
  if (protecaoAtiva || !sensorValido) {
    Serial.println("SERVO bloqueado: protecao ou falha de leitura.");
    return false;
  }
  if (!controleManualAtivo) {
    controleManualAtivo = true;
    posicaoServoManual = (nivelAnterior == 3);
  } else {
    posicaoServoManual = !posicaoServoManual;
  }
  return true;
}
bool alarmeSilenciadoAtual() { return alarmeSilenciado; }
bool modoManualAtual() { return controleManualAtivo; }
}

// ============================================================================
// 6. CALIBRACAO - armazenamento NVS
// ============================================================================
namespace Calibration {
namespace {
Preferences preferences;
float profundidadeCaixaCm = Config::PROFUNDIDADE_PADRAO_CM;
}
void begin() {
  preferences.begin("hydromonitor", false);
  profundidadeCaixaCm = preferences.getFloat("profundidade", Config::PROFUNDIDADE_PADRAO_CM);
  if (!std::isfinite(profundidadeCaixaCm) || profundidadeCaixaCm < Config::PROFUNDIDADE_MIN_CM || profundidadeCaixaCm > Config::PROFUNDIDADE_MAX_CM) {
    profundidadeCaixaCm = Config::PROFUNDIDADE_PADRAO_CM;
  }
  Serial.print("Dispositivo ID: ");
  Serial.println(Config::DEVICE_ID);
  Serial.print("Profundidade carregada da memoria: ");
  Serial.print(profundidadeCaixaCm, 1);
  Serial.println(" cm");
}
float profundidade() { return profundidadeCaixaCm; }
bool aplicarProfundidade(float novaProfundidade) {
  if (!std::isfinite(novaProfundidade) || novaProfundidade < Config::PROFUNDIDADE_MIN_CM || novaProfundidade > Config::PROFUNDIDADE_MAX_CM) {
    Serial.println("Profundidade ignorada: informe um valor entre 10 cm e 380 cm.");
    return false;
  }

  novaProfundidade = roundf(novaProfundidade * 10.0f) / 10.0f;
  if (novaProfundidade == profundidadeCaixaCm) return true;
  if (preferences.putFloat("profundidade", novaProfundidade) != sizeof(float)) {
    Serial.println("Falha ao salvar profundidade na memoria.");
    return false;
  }
  profundidadeCaixaCm = novaProfundidade;

  Serial.print("Profundidade salva na memoria do ESP32: ");
  Serial.print(profundidadeCaixaCm, 1);
  Serial.println(" cm");
  return true;
}
}

// ============================================================================
// 7. CONECTIVIDADE - Wi-Fi, MQTT, FreeRTOS, comandos e ACK
// ============================================================================
namespace Connectivity {
using namespace Config;
namespace {
// Somente a tarefa de rede acessa WiFiClient e PubSubClient.
#if HYDROSAVER_MQTT_TLS
WiFiClientSecure espClient;
#else
WiFiClient espClient;
#endif
PubSubClient client(espClient);
constexpr unsigned long WIFI_RETRY_MS = 15000;
constexpr unsigned long MQTT_RETRY_MS = 3000;
constexpr unsigned long TELEMETRIA_MAX_IDADE_MS = 3000;
constexpr unsigned long ACK_JANELA_REDUNDANCIA_MS = 10000;
constexpr unsigned long ACK_INTERVALO_REENVIO_MS = 250;
constexpr uint8_t ACK_MAX_ENVIOS = 3;

struct Comando { char texto[80]; unsigned long recebidoEm; };
struct Leitura { char json[512]; unsigned long geradaEm; };
struct Ack { char id[33]; bool executado; unsigned long geradoEm; };
QueueHandle_t filaAcks = nullptr;
Ack ackPendente{};
bool temAckPendente = false;

portMUX_TYPE ackTelemetriaMux = portMUX_INITIALIZER_UNLOCKED;
Ack ultimoAckTelemetria{};
bool temAckTelemetria = false;

// Deduplicacao limitada a sessao atual, sem gravar flash a cada clique.
Ack acksRecentes[16]{};
unsigned int proximoAck = 0;
QueueHandle_t filaComandos = nullptr;
QueueHandle_t filaTelemetria = nullptr;

void callbackMQTT(char* topic, byte* payload, unsigned int length);
bool processarProfundidade(const char* texto);
void executarComando(const Comando& cmd);
void tarefaRede(void*);

void callbackMQTT(char* topic, byte* payload, unsigned int length) {
  if (strcmp(topic, TOPICO_COMANDOS) != 0 || length == 0 ||
      length >= sizeof(Comando::texto) || !filaComandos) return;
  Comando cmd{};
  memcpy(cmd.texto, payload, length);
  cmd.recebidoEm = millis();
  if (xQueueSend(filaComandos, &cmd, 0) != pdPASS) {
    Serial.println("Fila de comandos cheia: comando descartado.");
  }
}

bool processarProfundidade(const char* texto) {
  constexpr char prefixo[] = "PROFUNDIDADE:";
  const char* inicio = texto + sizeof(prefixo) - 1;
  char* fim = nullptr;
  float valor = strtof(inicio, &fim);
  if (fim != inicio && *fim == '\0' && std::isfinite(valor)) {
    return Calibration::aplicarProfundidade(valor);
  }
  Serial.println("[CALIBRACAO] Valor invalido.");
  return false;
}

// Executada no loop principal: nao altera servo nem NVS em outra tarefa.
void executarComando(const Comando& cmd) {
  if (millis() - cmd.recebidoEm > 5000UL) return;
  constexpr char prefixoProf[] = "PROFUNDIDADE:";
  const char* separador = strchr(cmd.texto, '|');
  if (separador) {
    if (separador - cmd.texto != 32) return;
    for (int i = 0; i < 32; ++i) {
      char c = cmd.texto[i];
      if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return;
    }
    Ack ack{};
    memcpy(ack.id, cmd.texto, 32);
    ack.id[32] = '\0';
    for (const Ack& anterior : acksRecentes) {
      if (strcmp(ack.id, anterior.id) == 0) {
        ackPendente = anterior;
        temAckPendente = true;
        return;
      }
    }
    const char* acao = separador + 1;
    if (strcmp(acao, "MUTE") == 0) {
      Actuators::silenciar();
      ack.executado = true;
      Serial.println("[MQTT] MUTE processado (com ACK).");
    } else if (strcmp(acao, "SERVO") == 0) {
      ack.executado = Actuators::alternarServoRemoto();
      if (ack.executado) Serial.println("[MQTT] SERVO processado (com ACK).");
    } else if (strncmp(acao, prefixoProf, sizeof(prefixoProf) - 1) == 0) {
      ack.executado = processarProfundidade(acao);
    } else {
      return;
    }
    acksRecentes[proximoAck++ % 16] = ack;
    ackPendente = ack;
    temAckPendente = true;
    return;
  }

  // Compatibilidade com comandos legados sem identificador ACK.
  if (strcmp(cmd.texto, "MUTE") == 0) {
    Actuators::silenciar();
    Serial.println("[MQTT] MUTE processado.");
    return;
  }
  if (strcmp(cmd.texto, "SERVO") == 0) {
    if (Actuators::alternarServoRemoto()) Serial.println("[MQTT] SERVO processado.");
    return;
  }
  if (strncmp(cmd.texto, prefixoProf, sizeof(prefixoProf) - 1) == 0) {
    processarProfundidade(cmd.texto);
  }
}

void tarefaRede(void*) {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(SSID, WIFI_PASSWORD);
  unsigned long ultimaWiFi = millis();
  unsigned long ultimoMQTT = 0;
  bool primeiraTentativaMQTT = true;
  bool wifiEstavaConectado = false;

  Ack ackAtivo{};
  uint8_t enviosAckRestantes = 0;
  unsigned long proximoEnvioAckMs = 0;

  // Nunca enviar credenciais por MQTT sem TLS. Falha de configuracao nao para o loop local.
#if HYDROSAVER_MQTT_TLS
  const bool mqttConfigurado = MQTT_CA_CERT[0] != '\0';
  if (mqttConfigurado) espClient.setCACert(MQTT_CA_CERT);
#else
  const bool mqttConfigurado = MQTT_USERNAME[0] == '\0' && MQTT_PASSWORD[0] == '\0';
#endif
  if (!mqttConfigurado) Serial.println("[MQTT] Configuracao insegura/incompleta; rede MQTT desabilitada.");
  client.setServer(MQTT_SERVER, MQTT_PORT);
  client.setBufferSize(512);
  client.setSocketTimeout(3);
  client.setCallback(callbackMQTT);

  for (;;) {
    if (WiFi.status() != WL_CONNECTED) {
      if (wifiEstavaConectado) {
        Serial.println("Wi-Fi perdido; controle local continua.");
        espClient.stop();
        wifiEstavaConectado = false;
        primeiraTentativaMQTT = true;
      }
      if (millis() - ultimaWiFi >= WIFI_RETRY_MS) {
        ultimaWiFi = millis();
        WiFi.reconnect();
      }
    } else {
      if (!wifiEstavaConectado) {
        wifiEstavaConectado = true;
        primeiraTentativaMQTT = true;
        Serial.println("Wi-Fi conectado!");
#if HYDROSAVER_MQTT_TLS
        configTime(0, 0, NTP_SERVER);
#endif
      }
      bool pronto = mqttConfigurado;
#if HYDROSAVER_MQTT_TLS
      // Aguarda relogio valido para verificar a validade do certificado, somente na tarefa de rede.
      pronto = pronto && time(nullptr) >= 1700000000;
#endif
      if (pronto && !client.connected() &&
          (primeiraTentativaMQTT || millis() - ultimoMQTT >= MQTT_RETRY_MS)) {
        primeiraTentativaMQTT = false;
        String clientId = "ESP32-" + String(DEVICE_ID) + "-" + String(random(0xffff), HEX);
        const bool conectado = MQTT_USERNAME[0] != '\0'
            ? client.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD)
            : client.connect(clientId.c_str());
        if (conectado) {
          if (client.subscribe(TOPICO_COMANDOS, 1)) {
            Serial.println("MQTT conectado!");
          } else {
            client.disconnect();
          }
        }
        ultimoMQTT = millis();
      }
      if (pronto && client.connected() && client.loop()) {
        Ack novoAck{};
        if (xQueueReceive(filaAcks, &novoAck, 0) == pdPASS &&
            millis() - novoAck.geradoEm <= 7000UL) {
          ackAtivo = novoAck;
          enviosAckRestantes = ACK_MAX_ENVIOS;
          proximoEnvioAckMs = 0;
        }

        if (enviosAckRestantes > 0 && millis() >= proximoEnvioAckMs) {
          char payload[48];
          snprintf(
              payload,
              sizeof(payload),
              "%s|%s",
              ackAtivo.id,
              ackAtivo.executado ? "executado" : "recusado"
          );
          bool ok = client.publish(TOPICO_ACK, payload, false);
          client.loop();
          Serial.printf("[ACK] Publicado em %s -> %s (ok=%d)\n", TOPICO_ACK, payload, ok ? 1 : 0);
          enviosAckRestantes--;
          proximoEnvioAckMs = millis() + ACK_INTERVALO_REENVIO_MS;
        }

        Leitura leitura{};
        if (xQueueReceive(filaTelemetria, &leitura, 0) == pdPASS &&
            millis() - leitura.geradaEm <= TELEMETRIA_MAX_IDADE_MS) {
          client.publish(TOPICO_TELEMETRIA, leitura.json);
        }
      }
    }
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}
}

void begin() {
  filaComandos = xQueueCreate(8, sizeof(Comando));
  filaTelemetria = xQueueCreate(1, sizeof(Leitura));
  filaAcks = xQueueCreate(8, sizeof(Ack));
  if (!filaComandos || !filaTelemetria || !filaAcks ||
      xTaskCreate(tarefaRede, "HydroRede", 8192, nullptr, 1, nullptr) != pdPASS) {
    if (filaComandos) vQueueDelete(filaComandos);
    if (filaTelemetria) vQueueDelete(filaTelemetria);
    if (filaAcks) vQueueDelete(filaAcks);
    filaAcks = nullptr;
    filaComandos = nullptr;
    filaTelemetria = nullptr;
    Serial.println("Rede indisponivel: controle local ativo.");
  }
}

void processar() {
  // No maximo um comando por ciclo, sem esperar por rede.
  Comando cmd{};
  if (filaComandos && xQueueReceive(filaComandos, &cmd, 0) == pdPASS) {
    executarComando(cmd);
  }
}

// Chamado apos atualizar alarme e servo no loop local.
void confirmarProcessamento() {
  if (!temAckPendente) return;
  temAckPendente = false;
  ackPendente.geradoEm = millis();

  portENTER_CRITICAL(&ackTelemetriaMux);
  ultimoAckTelemetria = ackPendente;
  temAckTelemetria = true;
  portEXIT_CRITICAL(&ackTelemetriaMux);

  if (filaAcks && xQueueSend(filaAcks, &ackPendente, 0) != pdPASS) {
    Serial.println("[ACK] Fila cheia: confirmacao descartada.");
  }
}

bool obterAckRecenteParaTelemetria(char* idOut, size_t idLen, const char*& statusOut) {
  portENTER_CRITICAL(&ackTelemetriaMux);
  bool ativo = temAckTelemetria &&
               (millis() - ultimoAckTelemetria.geradoEm <= ACK_JANELA_REDUNDANCIA_MS);
  if (ativo) {
    strncpy(idOut, ultimoAckTelemetria.id, idLen - 1);
    idOut[idLen - 1] = '\0';
    statusOut = ultimoAckTelemetria.executado ? "executado" : "recusado";
  } else {
    temAckTelemetria = false;
  }
  portEXIT_CRITICAL(&ackTelemetriaMux);
  return ativo;
}

bool publicarTelemetria(const char* payload) {
  if (!filaTelemetria || !payload) return false;
  Leitura leitura{};
  if (strlen(payload) >= sizeof(leitura.json)) return false;
  strcpy(leitura.json, payload);
  leitura.geradaEm = millis();
  // Fila unitaria: guarda so a leitura mais recente, nao o historico offline.
  return xQueueOverwrite(filaTelemetria, &leitura) == pdPASS;
}
}

// ============================================================================
// 8. TELEMETRIA - publicacao JSON
// ============================================================================
namespace Telemetry {
namespace { unsigned long ultimoEnvioDados = 0; }
void publicarSeNecessario(float dist, int leituraLDR, int nivelAtual,
                         bool alarmeSilenciado, bool controleManualAtivo,
                         int anguloAlvo, float profundidadeCaixaCm,
                         bool sensorValido, bool protecaoAtiva) {
  if (millis() - ultimoEnvioDados >= Config::INTERVALO_TELEMETRIA_MS) {
    ultimoEnvioDados = millis();

    char ackId[33] = "";
    const char* ackStatus = nullptr;
    String campoAck = "";
    if (Connectivity::obterAckRecenteParaTelemetria(ackId, sizeof(ackId), ackStatus)) {
      campoAck = ",\"ack_id\":\"" + String(ackId) + "\",\"ack_status\":\"" + String(ackStatus) + "\"";
    }

    String jsonPayload = "{\"distancia_cm\":" + String(dist, 1) +
                         ",\"luz\":" + String(leituraLDR) +
                         ",\"nivel\":" + String(nivelAtual) +
                         ",\"alarme_silenciado\":" + String(alarmeSilenciado ? "true" : "false") +
                         ",\"modo_manual\":" + String(controleManualAtivo ? "true" : "false") +
                         ",\"servo_angulo\":" + String(anguloAlvo) +
                         ",\"profundidade_cm\":" + String(profundidadeCaixaCm, 1) +
                         ",\"sensor_valido\":" + String(sensorValido ? "true" : "false") +
                         ",\"protecao_ativa\":" + String(protecaoAtiva ? "true" : "false") +
                         campoAck + "}";

    Serial.println(jsonPayload); // Diagnostico local, mesmo sem rede.
    Connectivity::publicarTelemetria(jsonPayload.c_str());
  }
}
}

// ============================================================================
// 9. SETUP E LOOP - ciclo principal
// ============================================================================
void setup() {
  Sensors::begin();
  Actuators::begin();
  Serial.begin(Config::SERIAL_BAUD);
  Calibration::begin();
  Sensors::inicializarDistancia(Calibration::profundidade());
  Connectivity::begin();
}

void loop() {
  int leituraLDR = Sensors::lerLuz();
  Actuators::atualizarLuz(leituraLDR);

  const float profundidadeMedida = Calibration::profundidade();
  float dist = Sensors::lerDistancia(profundidadeMedida);
  int nivelAtual = Sensors::classificarNivel(dist, profundidadeMedida);
  bool sensorValido = Sensors::leituraValida() && nivelAtual != 0;
  bool protecaoAtiva = Sensors::protecaoAtiva();
  Actuators::atualizarNivel(nivelAtual);
  Actuators::atualizarProtecao(protecaoAtiva, sensorValido);
  Actuators::lerBotaoMute();
  Actuators::lerBotaoServo(nivelAtual);
  Connectivity::processar();
  Actuators::atualizarAlarme(nivelAtual);
  int anguloAlvo = Actuators::atualizarValvula(nivelAtual);
  Connectivity::confirmarProcessamento();

  Telemetry::publicarSeNecessario(dist, leituraLDR, nivelAtual,
      Actuators::alarmeSilenciadoAtual(), Actuators::modoManualAtual(),
      anguloAlvo, profundidadeMedida, sensorValido, protecaoAtiva);

  delay(50);
}