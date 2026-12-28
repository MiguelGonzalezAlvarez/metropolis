# Especificación Ejecutiva y Técnica — Proyecto "Metrópolis"

**Fecha:** Diciembre 2026  
**Plataformas Objetivo:** Navegador Web (PWA) y Android (APK nativo vía Capacitor)  
**Enfoque:** Arquitectura autoritativa en servidor, base de código única y diseño libre de riesgos de propiedad intelectual.

## 1. Estrategia Anti-Copyright (Blindaje Legal)
Las mecánicas de juego puras (tirar dados, moverse por un tablero cerrado, comprar propiedades, cobrar alquileres, subastar) no son registrables por derechos de autor. Metrópolis garantiza:
- **Nomenclatura 100% original:** `Eventos de Mercado`, `Fondo Cívico`, `Auditoría Fiscal / Detención`, `Plaza Cívica`, `Nodos de Transporte`, `Módulos`, `Torres`, `Créditos (CR)`.
- **Identidad visual diferenciada:** Diseño urbano/cívico moderno, paleta arquitectónica propia y sin mascotas o logotipos clásicos.
- **Tablero de 32 casillas (4 esquinas + 7 casillas por lado)** con reglas de aceleración (subasta automática obligatoria si no se compra, límite de rondas e inflación progresiva opcional).
- Verificación automática mediante `npm run ip-guard` en CI.

## 2. Arquitectura del Sistema
```mermaid
graph TB
    subgraph Clientes
        WEB[Navegador Web - PWA]
        APK[App Android - APK via Capacitor]
    end

    subgraph Infraestructura_Edge
        CDN[CDN / Hosting Estatico]
        LB[Load Balancer / API Gateway]
    end

    subgraph Backend_Autoritativo
        AUTH[Servicio Auth / REST API]
        WS[Servidor de Juego - WebSockets]
        ENGINE[Motor de Reglas y Maquina de Estados]
        BOT[Motor de IA / Bots]
    end

    subgraph Datos
        REDIS[(Redis - Estado de Partidas Activas)]
        PG[(PostgreSQL - Usuarios e Historial)]
    end

    WEB -->|HTTPS| CDN
    WEB -->|WSS / REST| LB
    APK -->|WSS / REST| LB

    LB --> AUTH
    LB --> WS

    AUTH --> PG
    WS <--> ENGINE
    ENGINE <--> BOT
    ENGINE <--> REDIS
    ENGINE -->|Al finalizar partida| PG
```

## 3. Casos de Uso
```mermaid
flowchart LR
    J([Jugador])
    H([Anfitrion / Host])
    B([Bot IA])
    S([Sistema / Servidor])

    subgraph Gestion_de_Salas
        UC1(Crear Sala y Configurar Reglas)
        UC2(Unirse a Sala por Codigo)
        UC3(Iniciar Partida)
        UC4(Gestionar Bots y Expulsar Jugadores)
    end

    subgraph Ciclo_de_Partida
        UC5(Tirar Dados y Mover Ficha)
        UC6(Comprar o Subastar Propiedad)
        UC7(Construir / Hipotecar Activos)
        UC8(Proponer y Aceptar Intercambios)
        UC9(Declarar Bancarrota)
        UC10(Reconectar a Partida Activa)
    end

    subgraph Control_del_Sistema
        UC11(Validar Reglas y Calcular Alquileres)
        UC12(Forzar Fin de Turno por Timeout)
    end

    H --> UC1
    H --> UC3
    H --> UC4
    H --> J

    J --> UC2
    J --> UC5
    J --> UC6
    J --> UC7
    J --> UC8
    J --> UC9
    J --> UC10

    B --> UC5
    B --> UC6
    B --> UC7

    S --> UC11
    S --> UC12
```

## 4. Máquina de Estados del Turno
```mermaid
flowchart TD
    START([Inicio de Turno]) --> JAIL{Esta en Auditoria / Detencion?}
    
    JAIL -- Si --> JAIL_OPT[Elegir: Pagar Fianza, Usar Carta o Tirar Dobles]
    JAIL_OPT --> ROLL[Tirar Dados en Servidor]
    JAIL -- No --> ROLL

    ROLL --> DOUBLES{Saco Dobles?}
    DOUBLES -- Si --> COUNT{Es el 3er doble seguido?}
    COUNT -- Si --> GO_JAIL[Enviar a Detencion] --> END_TURN([Fin de Turno])
    COUNT -- No --> MOVE[Mover Ficha]
    DOUBLES -- No --> MOVE

    MOVE --> PASS_START{Paso por Punto Cero?}
    PASS_START -- Si --> PAY_START[Acreditar Salario] --> EVAL[Evaluar Casilla Destino]
    PASS_START -- No --> EVAL

    EVAL --> TILE_TYPE{Tipo de Casilla}
    
    TILE_TYPE -- Propiedad Libre --> BUY_DEC{Desea Comprar?}
    BUY_DEC -- Si --> PAY_BUY[Descontar Saldo y Asignar Titulo] --> FREE_ACT
    BUY_DEC -- No --> AUCTION[Iniciar Subasta Publica] --> FREE_ACT

    TILE_TYPE -- Propiedad Ajena --> PAY_RENT[Calcular Alquiler]
    PAY_RENT --> FUNDS{Tiene Fondos?}
    FUNDS -- Si --> TRANSFER[Transferir Dinero al Dueno] --> FREE_ACT
    FUNDS -- No --> LIQUIDATE[Forzar Venta de Mejoras / Hipoteca]
    LIQUIDATE --> FUNDS_AFTER{Cubre la Deuda?}
    FUNDS_AFTER -- Si --> TRANSFER
    FUNDS_AFTER -- No --> BANKRUPT[Declarar Bancarrota y Transferir Activos] --> CHECK_WIN{Queda 1 Jugador?}
    CHECK_WIN -- Si --> GAME_OVER([Fin de Partida])
    CHECK_WIN -- No --> END_TURN

    TILE_TYPE -- Evento / Impuesto --> APPLY_EV[Aplicar Efecto de Carta o Cobro] --> FREE_ACT
    TILE_TYPE -- Propia / Neutra --> FREE_ACT

    FREE_ACT[Fase Libre: Construir, Hipotecar, Negociar] --> NEXT_STEP{Saco Dobles y no esta detenido?}
    NEXT_STEP -- Si --> ROLL
    NEXT_STEP -- No --> END_TURN
```

## 5. Flujo de Datos (DFD - Nivel 1)
```mermaid
flowchart LR
    P1[Cliente Jugador A] -->|1. Intencion JSON ej. BUY_PROPERTY| P_VAL[Proceso 1: Validador y Motor de Reglas]
    P_VAL -->|2. Leer estado actual| D1[(D1: Redis - Estado de Partida)]
    D1 -->|3. Estado de partida| P_VAL
    
    P_VAL -->|4. Guardar nuevo estado| D1
    P_VAL -->|5. Generar evento delta| P_SYNC[Proceso 2: Difusor WebSocket]
    
    P_SYNC -->|6. Broadcast estado actualizado| P1
    P_SYNC -->|6. Broadcast estado actualizado| P2[Clientes Jugadores B, C, D]
    
    P_VAL -->|7. Al finalizar partida: Resumen| P_HIST[Proceso 3: Gestor de Persistencia]
    P_HIST -->|8. Insertar estadisticas y resultados| D2[(D2: PostgreSQL)]
```

## 6. Criterios de Aceptación (DoD)
1. **Autoridad del Servidor (Anti-Trampas):** Intentar comprar una propiedad con saldo insuficiente devuelve `INSUFFICIENT_FUNDS` y no muta el estado.
2. **Resolución de Subasta:** Rechazar compra o agotar tiempo dispara subasta pública en < 500 ms y asigna el activo al mejor postor al expirar el temporizador.
3. **Reconexión sin Pérdida:** Ventana de 120 s para reconectar y recuperar el estado exacto; pasado ese tiempo, un Bot toma el control.
4. **Resolución de Bancarrota:** Liquidación forzada / transferencia de activos al acreedor o banca, paso a modo espectador y avance de turno sin bloqueos.
5. **Rendimiento:** Latencia de tirada < 200 ms, APK < 35 MB, responsive `360x640` a `4K` sin scroll horizontal, memoria < 250 MB.
