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

// Tópicos exclusivos do projeto
// (Para dispositivos customizados, troque para "hydromonitor/<ID>/dados", "/comandos" e "/config")
const char* topico_telemetria = "projeto/estacao/dados";
const char* topico_comandos   = "projeto/estacao/comandos";
const char* topico_config     = "projeto/estacao/config";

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

// Profundidade/altura do reservatório em cm (padrão 30 cm, atualizado pelo site)
float alturaReservatorio = 30.0;

// Variáveis de estado
bool alarmeSilenciado = false;
bool controleManualAtivo = false;
bool posicaoServoManual = false;
bool btnMuteAnt = HIGH, btnServoAnt = HIGH;
int nivelAnterior = -1;
int anguloServoAnterior = -1;

const int LIMIAR_LUZ = 200; // No ESP32 o ADC vai de 0 a 4095
unsigned long ultimoEnvioDados = 0;

// ==========================================
// 3. FUNÇÕES AUXILIARES (CONFIGURAÇÃO, WI-FI E MQTT)
// ==========================================

void atualizarAlturaReservatorio(float novaAltura) {
  if (novaAltura >= 10.0 && novaAltura <= 1000.0) {
    alturaReservatorio = novaAltura;
    preferences.putFloat("altura_cm", alturaReservatorio);

    Serial.print("Profundidade do reservatorio atualizada para: ");
    Serial.print(alturaReservatorio, 1);
    Serial.println(" cm");
  } else {
    Serial.println("Valor de altura invalido (use entre 10 e 1000 cm).");
  }
}

// Executada automaticamente ao receber comandos ("MUTE", "SERVO") ou configuração ("ALTURA:100")
void callbackMQTT(char* topic, byte* payload, unsigned int length) {
  if (length == 0) return;

  String msg = "";
  for (unsigned int i = 0; i < length; i++) {
    msg += (char)payload[i];
  }
  msg.trim();

  String msgUpper = msg;
  msgUpper.toUpperCase();

  Serial.print("MQTT [");
  Serial.print(topic);
  Serial.print("]: ");
  Serial.println(msg);

  if (msgUpper == "MUTE") {
    alarmeSilenciado = true;
  } else if (msgUpper == "SERVO") {
    if (!controleManualAtivo) {
      controleManualAtivo = true;
      posicaoServoManual = true;
    } else {
      posicaoServoManual = !posicaoServoManual;
    }
  } else if (msgUpper.startsWith("ALTURA:")) {
    float novaAltura = msg.substring(7).toFloat();
    atualizarAlturaReservatorio(novaAltura);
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
    String clientId = "ESP32-TCC-" + String(random(0xffff), HEX);

    if (client.connect(clientId.c_str())) {
      Serial.println(" Conectado!");
      client.subscribe(topico_comandos);
      client.subscribe(topico_config);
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
  Serial.setTimeout(50);

  // Carrega a última altura salva na flash do ESP32 (ou 30.0 cm na primeira vez)
  preferences.begin("hydromonitor", false);
  alturaReservatorio = preferences.getFloat("altura_cm", 30.0);
  if (alturaReservatorio < 10.0 || alturaReservatorio > 1000.0) {
    alturaReservatorio = 30.0;
  }

  Serial.print("Profundidade ativa do reservatorio: ");
  Serial.print(alturaReservatorio, 1);
  Serial.println(" cm");

  conectarWiFi();
  client.setServer(mqtt_server, mqtt_port);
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

  // 0. Leitura de Comandos da Serial (M, S ou ALTURA:100)
  if (Serial.available() > 0) {
    String cmdSerial = Serial.readStringUntil('\n');
    cmdSerial.trim();
    cmdSerial.toUpperCase();

    if (cmdSerial == "M") {
      alarmeSilenciado = true;
    } else if (cmdSerial == "S") {
      if (!controleManualAtivo) {
        controleManualAtivo = true;
        posicaoServoManual = true;
      } else {
        posicaoServoManual = !posicaoServoManual;
      }
    } else if (cmdSerial.startsWith("ALTURA:")) {
      atualizarAlturaReservatorio(cmdSerial.substring(7).toFloat());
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

  // 3. Leitura do Sensor Ultrassônico (média de 3 amostras)
  float somaDist = 0;
  int leiturasValidas = 0;
  for (int i = 0; i < 3; i++) {
    digitalWrite(TRIG, LOW);
    delayMicroseconds(2);
    digitalWrite(TRIG, HIGH);
    delayMicroseconds(10);
    digitalWrite(TRIG, LOW);

    long duracao = pulseIn(ECHO, HIGH, 25000);
    float d = (duracao > 0) ? (duracao * 0.0343) / 2.0 : 0.0;
    if (d > 0 && d < 400) {
      somaDist += d;
      leiturasValidas++;
    }
    delay(10);
  }

  float dist = (leiturasValidas > 0) ? (somaDist / leiturasValidas) : 0.0;

  // Determina o Nível de Água proporcional à altura cadastrada no site
  // (Tolerância de +3 cm no fundo evita "fora de alcance" quando a caixa esvazia totalmente)
  int nivelAtual = 0;
  if (dist > 0 && dist <= (alturaReservatorio + 3.0)) {
    float colunaAgua = alturaReservatorio - dist;
    if (colunaAgua < 0.0) colunaAgua = 0.0;

    float percentualAgua = (colunaAgua / alturaReservatorio) * 100.0;

    if (percentualAgua >= 67.0) {
      nivelAtual = 1; // CHEIO (>= 2/3 da altura)
    } else if (percentualAgua >= 33.0) {
      nivelAtual = 2; // MÉDIO (entre 1/3 e 2/3 da altura)
    } else {
      nivelAtual = 3; // CRÍTICO (< 1/3 da altura)
    }
  }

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
  }
  else if (nivelAtual == 2) {
    digitalWrite(LED_G, LOW);
    digitalWrite(LED_Y, HIGH);
    digitalWrite(LED_R, LOW);
    digitalWrite(BUZZER_PIN, LOW);
  }
  else if (nivelAtual == 3) {
    digitalWrite(LED_G, LOW);
    digitalWrite(LED_Y, LOW);
    digitalWrite(LED_R, HIGH);
    digitalWrite(BUZZER_PIN, !alarmeSilenciado ? HIGH : LOW);
  }
  else {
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
                         ",\"altura_cm\":" + String(alturaReservatorio, 1) +
                         ",\"luz\":" + String(leituraLDR) +
                         ",\"nivel\":" + String(nivelAtual) +
                         ",\"alarme_silenciado\":" + String(alarmeSilenciado ? "true" : "false") +
                         ",\"modo_manual\":" + String(controleManualAtivo ? "true" : "false") +
                         ",\"servo_angulo\":" + String(anguloAlvo) + "}";

    Serial.println(jsonPayload);
    client.publish(topico_telemetria, jsonPayload.c_str());
  }

  delay(50);
}