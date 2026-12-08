#include <WiFi.h>
#include <PubSubClient.h>
#include <ESP32Servo.h>
#include <Preferences.h>

// ==========================================
// 1. CONFIGURAÇÕES DE REDE E BROKER MQTT
// ==========================================
const char* ssid = "S1261091 6259";
const char* password = "0+34Uo64";

const char* mqtt_server = "test.mosquitto.org";
const int mqtt_port = 1883;

// ID único gravado de fábrica no dispositivo HydroMonitor
const char* device_id         = "HS-001";
const char* topico_telemetria = "hydromonitor/HS-001/dados";
const char* topico_comandos   = "hydromonitor/HS-001/comandos";

WiFiClient espClient;
PubSubClient client(espClient);
Preferences preferences;

// ==========================================
// 2. DEFINIÇÃO DOS PINOS E VARIÁVEIS
// ==========================================
const int TRIG = 12, ECHO = 13;
const int LED_R = 14, LED_G = 18, LED_Y = 19, LED_BRANCO = 5;
const int SERVO_PIN = 21, BUZZER_PIN = 4;
const int BTN_MUTE = 23, BTN_SERVO = 22, LDR_PIN = 35;

Servo meuServo;

// Calibração do reservatório:
// - 4 cm fixos no topo (distância mínima estável do sensor ultrassônico = 100%)
// - Profundidade configurável pelo site e salva na memória interna (NVS) do ESP32
const float DIST_CHEIO_CM = 4.0;
float profundidadeCaixaCm = 28.0; // Distância até o fundo (0%)
float ultimaDistValida = 28.0;
int falhasConsecutivas = 0;

// Variáveis de estado
bool alarmeSilenciado = false;
bool controleManualAtivo = false;
bool posicaoServoManual = false;
bool btnMuteAnt = HIGH, btnServoAnt = HIGH;
int nivelAnterior = -1;
int anguloServoAnterior = -1;

const int LIMIAR_LUZ = 200; // No ESP32 vai até 4095. Ajuste se necessário.
unsigned long ultimoEnvioDados = 0;

// ==========================================
// 3. FUNÇÕES AUXILIARES (CALIBRAÇÃO, WI-FI E MQTT)
// ==========================================
bool aplicarProfundidade(float novaProfundidade) {
  if (novaProfundidade < 10.0 || novaProfundidade > 380.0) {
    Serial.println("Profundidade ignorada: informe um valor entre 10 cm e 380 cm.");
    return false;
  }

  profundidadeCaixaCm = novaProfundidade;
  preferences.putFloat("profundidade", profundidadeCaixaCm);

  Serial.print("Profundidade salva na memoria do ESP32: ");
  Serial.print(profundidadeCaixaCm, 1);
  Serial.println(" cm");
  return true;
}

// Executada automaticamente quando a interface mandar "MUTE", "SERVO" ou "PROFUNDIDADE:<cm>"
void callbackMQTT(char* topic, byte* payload, unsigned int length) {
  if (length == 0) return;

  String comando = "";
  for (unsigned int i = 0; i < length; i++) {
    comando += (char)payload[i];
  }
  comando.trim();
  comando.toUpperCase();

  Serial.print("Comando MQTT recebido: ");
  Serial.println(comando);

  if (comando == "MUTE") {
    alarmeSilenciado = true;
  } else if (comando == "SERVO") {
    if (!controleManualAtivo) {
      controleManualAtivo = true;
      posicaoServoManual = (nivelAnterior == 3);
    } else {
      posicaoServoManual = !posicaoServoManual;
    }
  } else if (comando.startsWith("PROFUNDIDADE:")) {
    float novaProf = comando.substring(13).toFloat();
    aplicarProfundidade(novaProf);
  }
}

void conectarWiFi() {
  delay(10);
  Serial.print("Conectando ao Wi-Fi: ");
  Serial.println(ssid);

  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("\nWi-Fi conectado!");
  Serial.print("IP: ");
  Serial.println(WiFi.localIP());
}

void reconectarMQTT() {
  while (!client.connected()) {
    Serial.print("Conectando ao Broker Mosquitto...");
    String clientId = "ESP32-" + String(device_id) + "-" + String(random(0xffff), HEX);

    if (client.connect(clientId.c_str())) {
      Serial.println(" Conectado!");
      client.subscribe(topico_comandos);
    } else {
      Serial.print(" Falhou (rc=");
      Serial.print(client.state());
      Serial.println("). Tentando novamente em 3 segundos...");
      delay(3000);
    }
  }
}

// ==========================================
// 4. SETUP
// ==========================================
void setup() {
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LED_R, OUTPUT);
  pinMode(LED_G, OUTPUT);
  pinMode(LED_Y, OUTPUT);
  pinMode(LED_BRANCO, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  pinMode(BTN_MUTE, INPUT_PULLUP);
  pinMode(BTN_SERVO, INPUT_PULLUP);

  meuServo.attach(SERVO_PIN);
  meuServo.write(90);
  anguloServoAnterior = 90;

  Serial.begin(115200);

  // Carrega a última profundidade salva na memória interna (NVS) do ESP32
  preferences.begin("hydromonitor", false);
  profundidadeCaixaCm = preferences.getFloat("profundidade", 28.0);
  if (profundidadeCaixaCm < 10.0 || profundidadeCaixaCm > 380.0) {
    profundidadeCaixaCm = 28.0;
  }
  ultimaDistValida = profundidadeCaixaCm;

  Serial.print("Dispositivo ID: ");
  Serial.println(device_id);
  Serial.print("Profundidade carregada da memoria: ");
  Serial.print(profundidadeCaixaCm, 1);
  Serial.println(" cm");

  conectarWiFi();
  client.setServer(mqtt_server, mqtt_port);
  client.setBufferSize(512);
  client.setCallback(callbackMQTT);
}

// ==========================================
// 5. LOOP PRINCIPAL
// ==========================================
void loop() {
  if (!client.connected()) {
    reconectarMQTT();
  }
  client.loop();

  // 0. Leitura de Comandos da Serial (backup local)
  if (Serial.available() > 0) {
    char comando = Serial.read();
    if (comando == 'M') {
      alarmeSilenciado = true;
    } else if (comando == 'S') {
      if (!controleManualAtivo) {
        controleManualAtivo = true;
        posicaoServoManual = (nivelAnterior == 3);
      } else {
        posicaoServoManual = !posicaoServoManual;
      }
    }
  }

  // 1. LED Branco via LDR
  int leituraLDR = analogRead(LDR_PIN);
  digitalWrite(LED_BRANCO, leituraLDR > LIMIAR_LUZ ? HIGH : LOW);

  // 2. Leitura do Botão Mute Físico
  bool btnMuteAtual = digitalRead(BTN_MUTE);
  if (btnMuteAnt == HIGH && btnMuteAtual == LOW) {
    alarmeSilenciado = true;
    delay(50);
  }
  btnMuteAnt = btnMuteAtual;

  // 3. Leitura do Sensor Ultrassônico (mediana de 5 leituras)
  float leituras[5];
  int leiturasValidas = 0;
  for (int i = 0; i < 5; i++) {
    digitalWrite(TRIG, LOW);
    delayMicroseconds(2);
    digitalWrite(TRIG, HIGH);
    delayMicroseconds(10);
    digitalWrite(TRIG, LOW);

    // Timeout de 30.000 us cobre até ~500 cm (atende caixas grandes até 380 cm)
    long duracao = pulseIn(ECHO, HIGH, 30000);
    float d = (duracao > 0) ? (duracao * 0.0343) / 2.0 : 0.0;
    if (d >= 2.0 && d <= 400.0) {
      leituras[leiturasValidas++] = d;
    }
    delay(15);
  }

  float dist = ultimaDistValida;
  if (leiturasValidas > 0) {
    falhasConsecutivas = 0;
    for (int i = 0; i < leiturasValidas - 1; i++) {
      for (int j = i + 1; j < leiturasValidas; j++) {
        if (leituras[j] < leituras[i]) {
          float tmp = leituras[i];
          leituras[i] = leituras[j];
          leituras[j] = tmp;
        }
      }
    }
    dist = leituras[leiturasValidas / 2];
    ultimaDistValida = dist;
  } else {
    falhasConsecutivas++;
    if (falhasConsecutivas >= 10) {
      dist = 0.0; // Só indica erro se perder 10 ciclos seguidos
    }
  }

  // Determina o Nível de Água proporcional à profundidade configurada (4 cm = 100%, profundidade = 0%)
  float faixa = profundidadeCaixaCm - DIST_CHEIO_CM;
  float limiteCheio = DIST_CHEIO_CM + (faixa * 0.33); // ~67% a 100% = CHEIO
  float limiteMedio = DIST_CHEIO_CM + (faixa * 0.70); // ~30% a 67% = MÉDIO
  float margemFundo = (faixa * 0.25 > 15.0) ? (faixa * 0.25) : 15.0;
  float distMaxValida = profundidadeCaixaCm + margemFundo;
  if (distMaxValida > 400.0) distMaxValida = 400.0;

  int nivelAtual = 0;
  if (dist > 0 && dist <= limiteCheio) nivelAtual = 1;
  else if (dist > limiteCheio && dist <= limiteMedio) nivelAtual = 2;
  else if (dist > limiteMedio && dist <= distMaxValida) nivelAtual = 3;

  if (nivelAtual != nivelAnterior && nivelAtual != 0) {
    controleManualAtivo = false;
    if (nivelAtual != 3) {
      alarmeSilenciado = false;
    }
    nivelAnterior = nivelAtual;
  }

  // 4. Leitura do Botão Servo Físico
  bool btnServoAtual = digitalRead(BTN_SERVO);
  if (btnServoAnt == HIGH && btnServoAtual == LOW) {
    if (!controleManualAtivo) {
      controleManualAtivo = true;
      posicaoServoManual = (nivelAtual == 3);
    } else {
      posicaoServoManual = !posicaoServoManual;
    }
    delay(50);
  }
  btnServoAnt = btnServoAtual;

  // 5. LEDs e Controle do Alarme Sonoro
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

  // 6. Posição da Válvula (Servo Motor)
  int anguloAlvo = controleManualAtivo ? (posicaoServoManual ? 0 : 90) : (nivelAtual == 3 ? 90 : 0);

  if (anguloAlvo != anguloServoAnterior) {
    meuServo.write(anguloAlvo);

    digitalWrite(BUZZER_PIN, HIGH);
    delay(80);
    if (nivelAtual != 3 || alarmeSilenciado) {
      digitalWrite(BUZZER_PIN, LOW);
    }
    anguloServoAnterior = anguloAlvo;
  }

  // 7. Montagem e Envio do JSON (via Serial e via MQTT a cada 1 segundo)
  if (millis() - ultimoEnvioDados >= 1000) {
    ultimoEnvioDados = millis();

    String jsonPayload = "{\"distancia_cm\":" + String(dist, 1) +
                         ",\"luz\":" + String(leituraLDR) +
                         ",\"nivel\":" + String(nivelAtual) +
                         ",\"alarme_silenciado\":" + String(alarmeSilenciado ? "true" : "false") +
                         ",\"modo_manual\":" + String(controleManualAtivo ? "true" : "false") +
                         ",\"servo_angulo\":" + String(anguloAlvo) +
                         ",\"profundidade_cm\":" + String(profundidadeCaixaCm, 1) + "}";

    Serial.println(jsonPayload);
    client.publish(topico_telemetria, jsonPayload.c_str());
  }

  delay(50);
}