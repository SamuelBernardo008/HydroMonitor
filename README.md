# Documentação Técnica — HydroSystem

**Versão:** 1.0  
**Escopo:** Arquitetura IoT de Monitoramento e Controle Hídrico (HydroSaver + HydroMonitor)  
**Contexto:** Trabalho de Conclusão de Curso (TCC)  

---

## Sumário

1. [Visão Geral e Escopo](#1-visão-geral-e-escopo)
2. [Arquitetura do Ecossistema](#2-arquitetura-do-ecossistema)
3. [Stack Tecnológica](#3-stack-tecnológica)
4. [Especificação de Hardware e Firmware (HydroSaver)](#4-especificação-de-hardware-e-firmware-hydrosaver)
5. [Especificação da Aplicação Web (HydroMonitor)](#5-especificação-da-aplicação-web-hydromonitor)
6. [Protocolo de Comunicação MQTT e Contratos JSON](#6-protocolo-de-comunicação-mqtt-e-contratos-json)
7. [Regras de Negócio e Segurança Operacional](#7-regras-de-negócio-e-segurança-operacional)
8. [Estrutura de Diretórios](#8-estrutura-de-diretórios)
9. [Guia de Instalação, Configuração e Execução](#9-guia-de-instalação-configuração-e-execução)

---

## 1. Visão Geral e Escopo

O **HydroSystem** é uma plataforma distribuída de Internet das Coisas (IoT) projetada para o monitoramento contínuo de nível, detecção de violação física e atuação remota em reservatórios de água. O sistema combina processamento determinístico na borda (Edge Computing) com visualização analítica em tempo real na nuvem.

### 1.1. Separação de Responsabilidades

| Módulo | Camada | Descrição Técnica |
| :--- | :--- | :--- |
| **HydroSystem** | Ecossistema Integrado | Define a topologia de comunicação, os contratos de dados, as regras de domínio hídrico e a integração entre dispositivos de campo, broker de mensageria e aplicações clientes. |
| **HydroSaver** | Edge / Hardware (`ESP32`) | Unidade embarcada responsável pela aquisição e filtragem de sinais dos sensores (ultrassônico e luminosidade), atuação autônoma de segurança (válvula e alarme), armazenamento não volátil (NVS) e publicação/recepção MQTT. |
| **HydroMonitor** | Frontend Web (`React`) | Aplicação cliente para supervisão multi-dispositivo em tempo real, visualização 3D do reservatório, análise histórica, calibração remota de profundidade, mapa geográfico regional e controle auditado de atuadores. |

---

## 2. Arquitetura do Ecossistema

A comunicação entre o dispositivo embarcado e a interface web ocorre de forma assíncrona através de um Broker MQTT. O design arquitetural garante **isolamento de falhas**: em caso de perda de conectividade Wi-Fi ou indisponibilidade do broker, o **HydroSaver** mantém todas as malhas de controle e proteção física operando localmente sem degradação de segurança.

```text
+-----------------------------------+          +-----------------------------------+
|        HYDROSAVER (ESP32)         |          |       HYDROMONITOR (REACT)        |
|                                   |          |                                   |
|  - Sensor Ultrassonico HC-SR04    |          |  - Reservatorio 3D Animado        |
|  - Sensor de Luminosidade (LDR)   |          |  - Grafico Historico (Chart.js)   |
|  - Micro Servo (Valvula 0/90 deg) |          |  - Mapa 3D de Sao Paulo           |
|  - Buzzer, LEDs e Botoes Fisicos  |          |  - Gerenciador de Dispositivos    |
+-----------------+-----------------+          +-----------------+-----------------+
                  |                                              ^
                  |  Telemetria JSON (1s) / ACK                  |  Telemetria / ACK
                  v                                              |
+----------------------------------------------------------------------------------+
|                           BROKER MQTT (EMQX / Mosquitto)                         |
|   Topicos: hydromonitor/{ID}/dados | .../comandos | .../ack                      |
+----------------------------------------------------------------------------------+
                  |                                              ^
                  +-------------> API REST & Banco <-------------+
                                (Historico e Usuarios)
```

---

## 3. Stack Tecnológica

### 3.1. Hardware e Firmware (`HydroSaver`)
* **Microcontrolador:** ESP32 (arquitetura dual-core com Wi-Fi 802.11 b/g/n integrado).
* **Linguagem / Framework:** C++ sobre Arduino Core for ESP32.
* **Sistema Operacional de Tempo Real:** FreeRTOS (`xTaskCreate`, `xQueueCreate`, `xQueueOverwrite`, `portMUX_TYPE`).
* **Persistência Embarcada:** NVS (Non-Volatile Storage) via biblioteca `Preferences`.
* **Bibliotecas:** `WiFi.h`, `WiFiClientSecure.h`, `PubSubClient.h`, `ESP32Servo.h`.
* **Ambiente de Simulação:** Wokwi Simulator.

### 3.2. Frontend Web (`HydroMonitor`)
* **Biblioteca Principal:** React 18+ (`.jsx`) com Hooks customizados.
* **Build Tool:** Vite (com Hot Module Replacement).
* **Visualização de Dados:** Chart.js (`GraficoHistorico.jsx`).
* **Estilização:** CSS3 modularizado com Custom Properties, CSS Grid/Flexbox, estética Liquid Glass e sistema multi-tema (`Ocean`, `Dark`, `Light`, `High Contrast`, `Comfort`).
* **Iconografia:** Lucide React.
* **Hospedagem e CI/CD:** GitHub e Vercel.

---

## 4. Especificação de Hardware e Firmware (`HydroSaver`)

### 4.1. Mapa de Pinagem (GPIO)

| Componente | Pino ESP32 | Modo / Interface | Função no Circuito |
| :--- | :--- | :--- | :--- |
| Sensor Ultrassônico (`TRIG`) | `GPIO 12` | `OUTPUT` Digital | Disparo de pulso de 10 µs para medição acústica |
| Sensor Ultrassônico (`ECHO`) | `GPIO 13` | `INPUT` Digital | Leitura da duração do eco de retorno (`pulseIn`) |
| Sensor de Luminosidade (`LDR`) | `GPIO 35` | Entrada Analógica (ADC) | Detecção de incidência luminosa (abertura da tampa) |
| Micro Servo (`SERVO_PIN`) | `GPIO 21` | Saída PWM | Posicionamento da válvula (`0°` aberta / `90°` fechada) |
| Buzzer (`BUZZER_PIN`) | `GPIO 4` | `OUTPUT` Digital | Sinalização sonora de nível crítico e feedback tátil |
| LED Verde (`LED_G`) | `GPIO 18` | `OUTPUT` Digital | Indicador visual de Nível 1 (Cheio) |
| LED Amarelo (`LED_Y`) | `GPIO 19` | `OUTPUT` Digital | Indicador visual de Nível 2 (Médio) |
| LED Vermelho (`LED_R`) | `GPIO 14` | `OUTPUT` Digital | Indicador visual de Nível 3 (Crítico) |
| LED Branco (`LED_BRANCO`) | `GPIO 5` | `OUTPUT` Digital | Indicador visual de tampa aberta (`LDR > 200`) |
| Botão Silenciar (`BTN_MUTE`) | `GPIO 23` | `INPUT_PULLUP` (ISR `FALLING`) | Silenciamento local do alarme sonoro |
| Botão Válvula (`BTN_SERVO`) | `GPIO 22` | `INPUT_PULLUP` (ISR `FALLING`) | Alternância manual local da posição da válvula |

### 4.2. Arquitetura Concorrente (FreeRTOS)

O firmware divide a execução em duas frentes isoladas para evitar que latências de rede interfiram no controle físico:

1. **Loop Principal (`loop()`):** Executa a leitura dos sensores, filtragem por mediana, classificação de nível com histerese, tratamento de interrupções dos botões físicos (com debounce de 50 ms em ISR), acionamento do servo motor, atualização dos LEDs/buzzer e montagem do pacote de telemetria.
2. **Tarefa de Rede (`tarefaRede` — Stack 8192 bytes):** Gerencia exclusivamente a reconexão Wi-Fi, sincronização NTP (quando TLS ativo), conexão ao broker MQTT, assinatura de comandos e publicação das filas `filaTelemetria` (unitária com sobrescrita) e `filaAcks` (até 3 envios redundantes por confirmação).

---

## 5. Especificação da Aplicação Web (`HydroMonitor`)

### 5.1. Organização de Componentes

* **`Dashboard.jsx`:** Componente orquestrador que gerencia o estado global da estação ativa, sincroniza o perfil do usuário, calcula o percentual útil do reservatório e coordena os hooks de telemetria e histórico.
* **`Header.jsx`:** Cabeçalho fixo com gatilho para a gaveta de dispositivos, alternância de visualização para o mapa regional, controle de notificações push nativas e menu suspenso de perfil (edição de nome e upload de avatar redimensionado via Canvas para `256×256 px`).
* **`Reservatorio.jsx`:** Representação 3D do tanque com preenchimento líquido proporcional (`0%` a `100%`), ondas SVG em três camadas, bolhas ascendentes, tampa articulada animada, selos de classificação e botões de comando remoto (`MUTE` e `SERVO`) com feedback visual do ciclo ACK.
* **`GraficoHistorico.jsx`:** Gráfico de linha temporal baseado em Chart.js com seletor de janela de período, indicador de status do dispositivo e diferenciação visual para leituras ocorridas dentro da zona cega (`< 4,0 cm`).
* **`PainelDados.jsx`:** Apresenta 5 cartões KPI com ondas animadas (Distância, Luminosidade, Alarme, Modo Manual e Válvula), parâmetros operacionais vigentes e tabela histórica interativa com modal de detalhamento por registro.
* **`DeviceDrawer.jsx`:** Gaveta lateral para cadastro, conexão, remoção e calibração remota da profundidade de múltiplos reservatórios (`HS-XXX`), exibindo diagnósticos de conexão MQTT, servidor e telemetria.
* **`MapaSaoPaulo3D.jsx`:** Visualização espacial das estações monitoradas no estado de São Paulo.

### 5.2. Hooks Customizados

* **`useMQTT.js`:** Gerencia a conexão com o broker MQTT, assinatura de tópicos da estação ativa e detecção de expiração de telemetria.
* **`useDispositivos.js`:** Controla a lista de dispositivos do usuário, persistência de profundidade, envio de comandos com identificadores hexadecimais de 32 caracteres e rastreio de confirmações ACK.
* **`useHistorico.js`:** Realiza a busca e atualização das séries históricas via API REST.
* **`useNotificacaoNivel.js`:** Gerencia permissões e disparos da Web Notifications API quando o reservatório atinge nível crítico ou abertura de tampa.

---

## 6. Protocolo de Comunicação MQTT e Contratos JSON

Todos os tópicos são prefixados pelo identificador único do dispositivo (`HYDROSAVER_DEVICE_ID`, padrão `HS-001`).

### 6.1. Tópicos Utilizados

| Direção | Tópico | QoS | Frequência / Gatilho |
| :--- | :--- | :--- | :--- |
| ESP32 $\rightarrow$ Broker | `hydromonitor/{DEVICE_ID}/dados` | `0` | Periódica a cada `1000 ms` |
| Web $\rightarrow$ Broker | `hydromonitor/{DEVICE_ID}/comandos` | `1` | Sob demanda (ação do usuário) |
| ESP32 $\rightarrow$ Broker | `hydromonitor/{DEVICE_ID}/ack` | `0` | Imediata após execução/recusa (3 envios) |

### 6.2. Contrato de Telemetria (`.../dados`)

```json
{
  "distancia_cm": 10.5,
  "luz": 85,
  "nivel": 1,
  "alarme_silenciado": false,
  "modo_manual": false,
  "servo_angulo": 0,
  "profundidade_cm": 28.0,
  "sensor_valido": true,
  "protecao_ativa": false,
  "ack_id": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "ack_status": "executado"
}
```

*Nota: Os campos `ack_id` e `ack_status` são anexados redundantemente aos pacotes de telemetria durante uma janela de `10 segundos` após o processamento de um comando.*

### 6.3. Contrato de Comandos e Confirmação (`.../comandos` e `.../ack`)

* **Formato de Comando Auditado:** `<id_hex_32_chars>|<COMANDO>`
  * `<id_hex_32_chars>|MUTE` — Silencia o buzzer no ciclo crítico atual.
  * `<id_hex_32_chars>|SERVO` — Alterna manualmente a abertura/fechamento da válvula.
  * `<id_hex_32_chars>|PROFUNDIDADE:45.0` — Calibra e salva a profundidade total na memória NVS.
* **Formato de Resposta ACK:** `<id_hex_32_chars>|<status>`
  * Valores de `<status>`: `executado` ou `recusado`.

---

## 7. Regras de Negócio e Segurança Operacional

1. **Cálculo de Capacidade Útil (RN01):**  
   O percentual exibido é calculado considerando a distância mínima segura de topo (`DISTANCIA_CHEIO_CM = 4,0 cm`) e a profundidade total calibrada (`profundidade_cm`, padrão `28,0 cm`):
   $$\text{Percentual} = \text{clamp}\left(\text{round}\left(\frac{\text{profundidade} - \text{distância}}{\text{profundidade} - 4,0} \times 100\right),\ 0,\ 100\right)$$

2. **Faixas de Classificação de Nível (RN02):**  
   Considerando $\text{faixa} = \text{profundidade} - 4,0\text{ cm}$:
   * **Nível 1 (Cheio — `67%` a `100%`):** $\text{distância} \le 4,0 + 0,33 \times \text{faixa}$. LED Verde ativo; válvula aberta (`0°`).
   * **Nível 2 (Médio — `30%` a `66%`):** $\text{distância} \le 4,0 + 0,70 \times \text{faixa}$. LED Amarelo ativo; válvula aberta (`0°`).
   * **Nível 3 (Crítico — `0%` a `29%`):** $\text{distância} > 4,0 + 0,70 \times \text{faixa}$. LED Vermelho e buzzer ativos; válvula fechada (`90°`).
   * **Nível 0 (Falha):** $\text{distância} \le 0\text{ cm}$, menos de 3 ecos válidos em 5 disparos, ou leitura fora do limite máximo permitido.

3. **Histerese de Transição (RN03):**  
   Aplica-se uma banda morta de **±2 pontos percentuais** (`0,02 * faixa`) nas fronteiras entre Cheio/Médio (`65%`–`69%`) e Médio/Crítico (`28%`–`32%`) para impedir chaveamento intermitente causado por ondulações na água.

4. **Proteção Autônoma na Zona Cega (RN04):**  
   Leituras abaixo de `4,0 cm` (ou 3 ecos excessivamente curtos consecutivos) ativam `protecao_ativa = true`. O sistema comanda a abertura imediata da válvula (`0°`), bloqueia qualquer acionamento manual e exibe o prefixo `≈` na porcentagem. A saída do estado de proteção exige **3 ciclos consecutivos** com distância $\ge 5,0\text{ cm}$.

5. **Precedência de Segurança sobre Controle Manual (RN05):**  
   A proteção contra transbordamento e o bloqueio por falha de leitura (`sensor_valido = false`) sobrepõem-se ao modo manual. Além disso, qualquer transição válida entre os níveis 1, 2 e 3 retorna automaticamente a válvula ao controle automático.

6. **Reativação Automática do Alarme Sonoro (RN06):**  
   O comando `MUTE` silencia o buzzer apenas durante a permanência no Nível 3 atual. Ao sair da condição crítica, o estado de silenciamento é reiniciado para garantir alertas sonoros em ocorrências futuras.

7. **Validação de Calibração (RN07):**  
   A profundidade configurada deve situar-se entre `10,0 cm` e `380,0 cm` (com alcance máximo de eco de `400,0 cm`). Valores fora desse intervalo são rejeitados sem alteração da memória NVS.

8. **Idempotência e Expiração de Comandos (RN08):**  
   Comandos com idade superior a `5000 ms` são descartados. O firmware mantém um buffer circular dos últimos 16 identificadores ACK processados na sessão para evitar reexecução em caso de duplicação de pacotes na rede.

9. **Monitoramento de Vedação da Tampa (RN09):**  
   Leituras analógicas do sensor LDR superiores a `200` indicam abertura da tampa, acionando o LED branco físico, a animação de abertura no reservatório 3D e alertas visuais/push.

---

## 8. Estrutura de Diretórios

```text
hydrosystem/
├── firmware/
│   └── HydroSaver.ino                 # Código-fonte consolidado do ESP32 (FreeRTOS + MQTT + NVS)
└── frontend/
    ├── index.html                     # Ponto de entrada HTML da aplicação
    ├── package.json                   # Dependências e scripts NPM
    ├── vite.config.js                 # Configuração do bundler Vite
    └── src/
        ├── config.js                  # Constantes de domínio (distância cheio, profundidade padrão, limiar LDR)
        ├── themes.css                 # Definição de tokens CSS para os 5 temas visuais
        ├── Dashboard.jsx              # Orquestração de estado, cálculos e modais legais
        ├── Dashboard.css              # Grid Bento, componentes Liquid Glass e responsividade
        ├── components/
        │   ├── Header.jsx             # Cabeçalho fixo, notificações e gestão de perfil
        │   ├── Reservatorio.jsx       # Tanque 3D animado, ondas SVG e controles com status ACK
        │   ├── GraficoHistorico.jsx   # Gráfico histórico Chart.js com marcação de zona cega
        │   ├── PainelDados.jsx        # Cartões KPI, parâmetros operacionais e tabela interativa
        │   ├── DeviceDrawer.jsx       # Gaveta lateral de dispositivos e calibração remota
        │   └── MapaSaoPaulo3D.jsx     # Mapa geográfico das estações monitoradas em SP
        ├── hooks/
        │   ├── useMQTT.js             # Gerenciamento de conexão e telemetria MQTT
        │   ├── useDispositivos.js     # Gestão de dispositivos e envio de comandos com ACK
        │   ├── useHistorico.js        # Sincronização de histórico de leituras
        │   └── useNotificacaoNivel.js # Integração com notificações nativas do navegador
        └── services/
            └── api.js                 # Camada de comunicação HTTP com a API REST
```

---

## 9. Guia de Instalação, Configuração e Execução

### 9.1. Pré-requisitos
* **Node.js** `v18.0` ou superior e **npm**.
* **Arduino IDE** (`v2.x`), **PlatformIO** ou simulador **Wokwi**.
* Bibliotecas Arduino: `ESP32Servo` e `PubSubClient`.

### 9.2. Configuração e Execução do Frontend (`HydroMonitor`)

```bash
# 1. Acesse o diretório do frontend
cd frontend

# 2. Instale as dependências do projeto
npm install

# 3. Inicie o servidor de desenvolvimento local
npm run dev
```

Para gerar o build otimizado para produção (deploy na Vercel):

```bash
npm run build
```

### 9.3. Configuração e Execução do Firmware (`HydroSaver`)

1. Abra o arquivo `firmware/HydroSaver.ino` na Arduino IDE ou importe-o em um projeto ESP32 no **Wokwi**.
2. Na seção `1. CONFIGURACOES` do código, defina o identificador único do dispositivo e os parâmetros de rede:
   ```cpp
   #define HYDROSAVER_DEVICE_ID "HS-001"
   #define HYDROSAVER_MQTT_TLS 0 // 0 = Broker público (porta 1883) | 1 = Broker privado TLS (porta 8883)

   constexpr char SSID[] = "Wokwi-GUEST";
   constexpr char WIFI_PASSWORD[] = "";
   constexpr char MQTT_SERVER[] = "broker.emqx.io";
   ```
3. Compile e grave o firmware na placa ESP32 (ou inicie a simulação no Wokwi) mantendo o monitor serial em `115200 baud`.
4. No painel **HydroMonitor**, abra a gaveta lateral de dispositivos, cadastre o identificador configurado (`HS-001`) e conecte-se para iniciar o monitoramento em tempo real.
