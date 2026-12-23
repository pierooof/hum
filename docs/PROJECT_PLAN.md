# Hum: plan de proyecto

Estado: MVP implementado y en producción en <https://hum.pierooof.dev>. Plan redactado el 23-12-2026.

Decisiones ya tomadas: cola sobre PostgreSQL (pg-boss) sin Redis, interfaz en inglés y español, diseño "sala de máquinas" (antes "instrumento nocturno"), alertas después del MVP.

## Índice

1. [Resumen del producto](#1-resumen-del-producto)
2. [Requisitos](#2-requisitos)
3. [Arquitectura técnica](#3-arquitectura-técnica)
4. [Diagramas](#4-diagramas)
5. [Estructura de carpetas](#5-estructura-de-carpetas)
6. [Modelo de datos](#6-modelo-de-datos)
7. [API REST](#7-api-rest)
8. [Jobs y workers](#8-jobs-y-workers)
9. [Cálculo de uptime](#9-cálculo-de-uptime)
10. [Detección de incidentes](#10-detección-de-incidentes)
11. [Seguridad y SSRF](#11-seguridad-y-ssrf)
12. [Gestión de errores](#12-gestión-de-errores)
13. [Testing](#13-testing)
14. [Despliegue](#14-despliegue)
15. [Variables de entorno](#15-variables-de-entorno)
16. [Riesgos técnicos](#16-riesgos-técnicos)
17. [Alternativas tecnológicas](#17-alternativas-tecnológicas)
18. [Justificación de decisiones](#18-justificación-de-decisiones)
19. [Roadmap](#19-roadmap)
20. [Criterios de aceptación](#20-criterios-de-aceptación)
21. [Anexo: diseño de interfaz](#21-anexo-diseño-de-interfaz)

---

## 1. Resumen del producto

Hum comprueba periódicamente sitios web y servicios HTTP/HTTPS y muestra si responden, cuánto tardan y desde cuándo fallan. Cada usuario tiene un panel privado y puede publicar páginas de estado accesibles por URL.

**Para quién:** desarrolladores y equipos pequeños con pocos servicios que vigilar.

**Qué demuestra como proyecto:** API REST, procesamiento asíncrono con cola persistente, series temporales con agregación, defensa contra SSRF y visualización de métricas.

**Alcance del MVP**

| Incluido | Fuera del MVP |
|---|---|
| Registro, sesión y cuenta | Verificación de email y recuperación de contraseña |
| CRUD de monitores HTTP/HTTPS | Monitores TCP, ping o DNS |
| Comprobaciones, historial y métricas | Comprobación desde varias regiones |
| Incidentes automáticos | Alertas por email o webhook (primera ampliación) |
| Status Pages públicas | Dominios propios, equipos y roles |
| Interfaz EN/ES | Landing comercial, facturación |

Sin alertas, el usuario tiene que entrar a mirar para enterarse de una caída. Es la limitación principal del MVP.

Sin proveedor de correo no hay recuperación de contraseña: quien la olvide pierde el acceso hasta que se añada.

## 2. Requisitos

### 2.1 Funcionales

| ID | Requisito |
|---|---|
| RF-01 | Registrarse, iniciar y cerrar sesión |
| RF-02 | Cambiar nombre, idioma y contraseña; eliminar la cuenta |
| RF-03 | Dashboard privado con el estado actual de todos los monitores |
| RF-04 | Crear, editar y eliminar monitores |
| RF-05 | Configurar intervalo (1, 5, 15, 30 o 60 min; por defecto 5) y timeout (1 a 30 s; por defecto 10) |
| RF-06 | Activar, pausar y "comprobar ahora" |
| RF-07 | Registrar código de respuesta, latencia y tipo de error de cada comprobación |
| RF-08 | Uptime de hoy, 7 y 30 días, y tiempo medio de respuesta |
| RF-09 | Historial de comprobaciones y gráficas temporales |
| RF-10 | Abrir y cerrar incidentes automáticamente y mostrar su historial |
| RF-11 | Crear status pages públicas con los monitores elegidos y sus incidentes |

### 2.2 No funcionales

| ID | Requisito | Objetivo |
|---|---|---|
| RNF-01 | Aislamiento | Ninguna comprobación se ejecuta en el proceso HTTP |
| RNF-02 | Puntualidad | El 95 % de las comprobaciones empieza menos de 30 s después de su hora |
| RNF-03 | Capacidad | 500 monitores activos con un solo worker |
| RNF-04 | API | p95 < 300 ms en lecturas del dashboard con 30 días de datos |
| RNF-05 | Seguridad | Ninguna petición saliente a direcciones no públicas |
| RNF-06 | Idempotencia | Repetir un job no duplica resultados, métricas ni incidentes |
| RNF-07 | Durabilidad | Reiniciar cualquier proceso no pierde programación ni datos |
| RNF-08 | Accesibilidad | WCAG 2.2 AA; el estado nunca se comunica solo con color |
| RNF-09 | Responsive | Utilizable desde 360 px de ancho |
| RNF-10 | Coste | Desplegable en Railway Hobby con un gasto del orden de 5 a 8 USD al mes (estimación) |

## 3. Arquitectura técnica

Un monolito modular en un monorepo, desplegado como **dos procesos** que comparten código y base de datos.

| Componente | Vive en | Responsabilidad |
|---|---|---|
| API REST | proceso `web` | Autenticación, CRUD, lectura de métricas, status pages. Sirve además la SPA compilada |
| Scheduler | proceso `worker` | Decide qué monitores tocan y encola sus jobs |
| Cola de trabajos | PostgreSQL (pg-boss) | Persistencia de jobs, reintentos, deduplicación |
| Workers | proceso `worker` | Consumen jobs con concurrencia limitada |
| Servicio de monitorización | módulo `checker` | Petición HTTP protegida contra SSRF y medición. No conoce la base de datos |
| Agregación de métricas | módulo `metrics` | Actualiza contadores por hora y calcula uptime |
| Incidentes | módulo `incidents` | Máquina de estados por monitor |
| Persistencia | PostgreSQL + Prisma | Fuente única de verdad |

### Cómo se comunican

- El navegador habla con `web` por HTTP/JSON en el mismo origen. El dashboard refresca por *polling* cada 15 a 30 s.
- `web` y `worker` **no se llaman entre sí**. Se comunican a través de PostgreSQL: datos y cola.
- "Comprobar ahora" hace que `web` encole un job y responda `202 Accepted`.
- El `worker` es el único proceso que hace peticiones a direcciones indicadas por usuarios.

### Cómo se evita bloquear el servidor HTTP

1. Las comprobaciones viven en otro proceso, con su propio *event loop* y memoria.
2. `web` solo encola; nunca espera el resultado de una comprobación.
3. El `worker` limita la concurrencia (`WORKER_CONCURRENCY`, 20 por defecto).
4. Cada comprobación tiene un plazo total que cubre DNS, conexión, TLS, redirects y cabeceras.
5. Las consultas pesadas leen agregados por hora, no resultados individuales.

### Redis y BullMQ: evaluación

**No son necesarios para el MVP.** Con 500 monitores al intervalo mínimo hay unas 8 comprobaciones por segundo como máximo, muy por debajo de lo que soporta una cola sobre PostgreSQL.

| | pg-boss (elegido) | BullMQ + Redis |
|---|---|---|
| Servicios que operar | Solo PostgreSQL | PostgreSQL y Redis |
| Consistencia datos/cola | Se encola en la misma transacción que actualiza el monitor | Requiere patrón *outbox* o tolerar huecos |
| Coste y memoria | Sin servicio adicional | Un servicio más |
| Rendimiento máximo | Suficiente para este volumen | Muy superior |
| Carga sobre la BD | Añade *polling* y escrituras de jobs | Ninguna |

**Cuándo migrar:** si la cola compite de forma medible con las consultas del producto, o el volumen sostenido pasa de unos cientos de jobs por segundo. Para que sea barato, el código de negocio usa una interfaz pequeña (`enqueueCheck`, `startConsumers`) y no la API de pg-boss directamente.

## 4. Diagramas

### 4.1 Componentes

```mermaid
flowchart LR
  U[Navegador] -->|HTTPS / JSON| W
  V[Visitante de status page] -->|HTTPS| W
  subgraph Railway
    W["web: Express, API y SPA"]
    subgraph K["worker"]
      S[Scheduler] --> C[Consumidores]
      C --> CH[Checker y guard SSRF]
      C --> P[Métricas e incidentes]
    end
    DB[("PostgreSQL: datos y cola")]
  end
  W --> DB
  S --> DB
  C --> DB
  P --> DB
  CH -->|solo destinos públicos| T[Sitios monitorizados]
```

### 4.2 Ciclo de una comprobación

```mermaid
sequenceDiagram
  participant S as Scheduler
  participant DB as PostgreSQL
  participant W as Worker
  participant T as Sitio destino
  S->>DB: BEGIN, tomar monitores vencidos (SKIP LOCKED)
  S->>DB: avanzar next_check_at y encolar jobs, COMMIT
  W->>DB: reclamar job
  W->>DB: leer monitor
  W->>W: validar URL y DNS
  W->>T: GET o HEAD con plazo total
  T-->>W: código y cabeceras
  W->>DB: BEGIN, bloquear monitor
  W->>DB: insertar resultado (idempotente)
  W->>DB: actualizar contador horario, estado e incidente
  W->>DB: COMMIT y completar job
```

### 4.3 Estados de un monitor

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> UP: primer éxito
  PENDING --> DOWN: N fallos seguidos
  UP --> DOWN: N fallos seguidos, abre incidente
  DOWN --> UP: M éxitos seguidos, cierra incidente
  UP --> PAUSED: pausar
  DOWN --> PAUSED: pausar, cierra incidente
  PENDING --> PAUSED: pausar
  PAUSED --> PENDING: reanudar
```

N = 2 y M = 2 (ver sección 10). `PAUSED` es lo que ve el usuario: en la base de datos equivale a `enabled = false`.

### 4.4 Entidades

```mermaid
erDiagram
  USER ||--o{ SESSION : tiene
  USER ||--o{ MONITOR : posee
  USER ||--o{ STATUS_PAGE : publica
  MONITOR ||--o{ CHECK_RESULT : genera
  MONITOR ||--o{ MONITOR_HOURLY_STAT : agrega
  MONITOR ||--o{ INCIDENT : sufre
  STATUS_PAGE ||--o{ STATUS_PAGE_MONITOR : incluye
  MONITOR ||--o{ STATUS_PAGE_MONITOR : aparece
```

## 5. Estructura de carpetas

```text
hum/
├── apps/
│   ├── web/                    # React + Vite + Tailwind
│   │   ├── src/
│   │   │   ├── pages/          # una por ruta
│   │   │   ├── components/     # UI compartida (HeartbeatStrip, gráficas...)
│   │   │   ├── i18n/           # en.ts, es.ts
│   │   │   ├── lib/            # cliente API, formateadores
│   │   │   └── app.tsx         # rutas
│   │   └── e2e/                # Playwright
│   └── server/
│       ├── prisma/             # schema.prisma y migraciones
│       ├── src/
│       │   ├── web.ts          # arranque del proceso HTTP
│       │   ├── worker.ts       # arranque del worker
│       │   ├── http/           # app Express, rutas, middleware
│       │   ├── modules/        # auth, monitors, metrics, incidents, status-pages
│       │   ├── checker/        # guard SSRF y petición HTTP
│       │   ├── jobs/           # cola, scheduler, consumidores, limpieza
│       │   └── db.ts
│       └── test/
├── packages/
│   └── shared/                 # esquemas Zod y tipos compartidos
├── docs/PROJECT_PLAN.md
├── docker-compose.yml          # PostgreSQL local
├── Dockerfile
└── package.json                # npm workspaces
```

`web.ts` y `worker.ts` son dos entradas del mismo paquete. Separarlos en dos paquetes obligaría a extraer la persistencia sin aportar aislamiento.

## 6. Modelo de datos

Todos los `timestamp` son `timestamptz` en UTC. Los identificadores son UUID, salvo `check_result` (bigint).

### user
`id`, `email` (único, en minúsculas), `password_hash`, `name`, `locale` (`en` | `es`), `created_at`

### session
`id`, `user_id`, `token_hash` (único), `expires_at`, `created_at`

### monitor

| Campo | Notas |
|---|---|
| `id`, `user_id`, `name`, `url` | URL normalizada |
| `hostname` | Para la cuota por host |
| `method` | `GET` (por defecto) o `HEAD` |
| `interval_seconds`, `timeout_ms` | El timeout es siempre menor que el intervalo |
| `enabled` | Falso significa pausado |
| `state`, `state_since` | `PENDING`, `UP`, `DOWN`, y desde cuándo |
| `consecutive_failures`, `consecutive_successes`, `streak_started_at` | Para incidentes: el inicio es el primer fallo de la racha |
| `next_check_at`, `last_checked_at`, `last_latency_ms`, `last_status_code`, `last_error` | Programación y lectura rápida del dashboard |
| `config_version` | Sube al cambiar URL o método; descarta resultados obsoletos |
| `created_at` | |

Índice: `(next_check_at) WHERE enabled`, `(user_id)`, `(hostname)`.

### check_result

`id`, `monitor_id`, `scheduled_at`, `checked_at`, `trigger` (`SCHEDULED` | `MANUAL`), `ok`, `status_code?`, `latency_ms?`, `error_type?`

- `UNIQUE (monitor_id, scheduled_at)` garantiza la idempotencia.
- Índice `(monitor_id, checked_at DESC)`.
- No se guarda cuerpo ni cabeceras de la respuesta.

`error_type`: `DNS`, `CONNECTION`, `TLS`, `TIMEOUT`, `HTTP_STATUS`, `TOO_MANY_REDIRECTS`, `BLOCKED_ADDRESS`, `INTERNAL`.

### monitor_hourly_stat

Clave primaria `(monitor_id, hour_start)`. Campos: `up_count`, `down_count`, `latency_sum_ms`, `latency_min_ms`, `latency_max_ms`.

### incident

`id`, `monitor_id`, `started_at`, `resolved_at?`, `cause` (`error_type` inicial), `status_code?`, `resolution?` (`RECOVERED` | `PAUSED` | `CONFIG_CHANGED`)

Índice único parcial `(monitor_id) WHERE resolved_at IS NULL`: como mucho un incidente abierto por monitor.

### status_page y status_page_monitor

- `status_page`: `id`, `user_id`, `slug` (único), `title`, `description?`, `published`, `created_at`
- `status_page_monitor`: `status_page_id`, `monitor_id`, `display_name`, `position`

### worker_heartbeat

`id` (fila única), `last_tick_at`. Permite saber si el worker sigue vivo.

### Retención y volumen

| Dato | Retención |
|---|---|
| `check_result` | 14 días |
| `monitor_hourly_stat` | 13 meses |
| `incident` | Mientras exista el monitor |
| Jobs completados | 1 día |

Estimación con 500 monitores: a intervalos de 5 minutos, unos 2 millones de resultados en 14 días (del orden de 0,5 GB con índices). Todos a 1 minuto, unos 10 millones (del orden de 2,5 GB). Se medirá con datos reales.

Prisma no expresa índices parciales ni `FOR UPDATE SKIP LOCKED`: van en SQL dentro de la migración y en consultas `$queryRaw` parametrizadas.

## 7. API REST

Prefijo `/api/v1`. JSON. Sesión por cookie. Validación con los esquemas Zod de `packages/shared`.

| Método y ruta | Descripción |
|---|---|
| `POST /auth/register` | Crear cuenta |
| `POST /auth/login` · `POST /auth/logout` | Sesión |
| `GET /me` · `PATCH /me` | Perfil e idioma |
| `PUT /me/password` | Cambia la contraseña y cierra las demás sesiones |
| `DELETE /me` | Elimina la cuenta y sus datos (pide contraseña) |
| `GET /monitors` · `POST /monitors` | Listar y crear |
| `GET /monitors/:id` · `PATCH /monitors/:id` · `DELETE /monitors/:id` | Detalle, edición (incluye pausar) y borrado |
| `POST /monitors/:id/checks` | Comprobar ahora. `202`, o `409` si ya hay una en cola o en curso; una cada 30 s por monitor |
| `GET /monitors/:id/checks?cursor=&limit=` | Historial paginado |
| `GET /monitors/:id/metrics?range=24h\|7d\|30d` | Uptime, latencia, serie temporal |
| `GET /incidents?monitorId=&status=&cursor=` | Incidentes del usuario |
| `GET /status-pages` · `POST /status-pages` | Listar y crear |
| `GET /status-pages/:id` · `PUT` · `DELETE` | Gestión; `PUT` reemplaza la página entera, con sus monitores y su orden |
| `GET /public/status-pages/:slug` | Sin sesión; caché de 30 s |
| `GET /system/status` | Último latido del worker (con sesión) |
| `GET /health/live` · `GET /health/ready` | Sondas, sin prefijo |

**Errores**

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid input", "fields": { "url": "URL_NOT_ALLOWED" } } }
```

La API devuelve códigos estables y el frontend los traduce. Estados usados: 400, 401, 403, 404, 409, 422, 429, 500.

Un recurso de otro usuario responde `404`, no `403`, para no revelar que existe.

## 8. Jobs y workers

### Colas

| Cola | Disparo | Datos | Política |
|---|---|---|---|
| `check` | Scheduler o "comprobar ahora" | `monitorId`, `scheduledAt`, `trigger` | Un job pendiente o activo por monitor (`singletonKey = monitorId`); expira a los 60 s; 1 reintento solo por fallo de infraestructura |
| `cleanup` | Cron diario | ninguno | Borra datos vencidos por lotes; 3 reintentos con *backoff* |

No hay job de agregación: los contadores se actualizan al guardar cada resultado.

La semántica exacta de la política de cola de pg-boss (`exclusive`) se verificará con una prueba contra la versión instalada antes de depender de ella.

### Scheduler

Cada 10 s, en una sola transacción:

1. `SELECT ... FROM monitor WHERE enabled AND next_check_at <= now() ORDER BY next_check_at LIMIT 200 FOR UPDATE SKIP LOCKED`
2. Encolar un job por monitor, con la misma transacción.
3. `next_check_at = now() + intervalo`.
4. Actualizar `worker_heartbeat`.

- No se "recuperan" comprobaciones atrasadas tras una caída: se hace una y se sigue desde ahí.
- Al crear monitores se reparte la primera ejecución con un desfase aleatorio para evitar picos.

### Procesado de un resultado

Una transacción:

1. Bloquear la fila del monitor.
2. Descartar si el monitor no existe, está pausado o cambió `config_version`.
3. Insertar el resultado con `ON CONFLICT DO NOTHING`; si ya existía, terminar.
4. Si es `SCHEDULED` y no es `INTERNAL`: actualizar contador horario, rachas, estado e incidente.
5. Actualizar `last_*` del monitor.

Las comprobaciones manuales aparecen en el historial, pero **no cuentan** para uptime ni incidentes, para que nadie pueda alterar sus métricas pulsando el botón.

Una web caída es un **resultado válido**, no un job fallido: no se reintenta.

### Capacidad y apagado

Con 20 comprobaciones simultáneas y respuestas de 500 ms caben unas 40 por segundo. Si todo agotara un timeout de 10 s, el ritmo bajaría a 2 por segundo y se acumularía retraso, sin apilar duplicados. Se expone el retraso de cola en los logs.

Con `SIGTERM`, el worker deja de reclamar jobs, termina los activos (máximo 30 s) y cierra conexiones.

## 9. Cálculo de uptime

```text
uptime = comprobaciones correctas / (correctas + fallidas) × 100
```

| Regla | Decisión |
|---|---|
| Éxito | Respuesta final 2xx dentro del plazo, tras un máximo de 5 redirects |
| No cuentan | Manuales, errores `INTERNAL`, periodos pausados |
| Sin datos | Se muestra "—", nunca 100 % |
| Cobertura | Porcentaje de horas de la ventana (desde que existe el monitor) con al menos una comprobación válida. Se muestra junto al uptime |
| Hoy | Desde las 00:00 **UTC**, rotulado como UTC |
| 7 y 30 días | Ventanas móviles con granularidad de una hora, incluida la actual |
| Latencia media | `latency_sum_ms / up_count`: solo respuestas correctas |
| p95 | Solo en la vista de 24 h, desde resultados individuales |
| Redondeo | Dos decimales, truncando: 99,999 no se muestra como 100 |

**Latencia:** tiempo desde el inicio hasta recibir las cabeceras finales (DNS, TCP, TLS, redirects y espera). No incluye la descarga del cuerpo.

**Ventajas:** simple, explicable y comprobable. **Desventajas:** la precisión está limitada por el intervalo (con 5 minutos, una caída de 2 minutos puede no verse) y, si se cambia el intervalo, los tramos con más comprobaciones pesan más.

**Alternativa descartada:** uptime por duración (tiempo entre cambios de estado). Refleja mejor la duración real, pero obliga a registrar pausas y huecos como intervalos, con muchos más casos límite.

Gráficas: la vista de 24 h usa resultados individuales (hasta 1.440 puntos); 7 y 30 días usan agregados por hora.

## 10. Detección de incidentes

| Evento | Acción |
|---|---|
| 2 fallos programados seguidos con el monitor en `UP` o `PENDING` | Pasa a `DOWN` y abre incidente; `started_at` = hora del **primer** fallo |
| 2 éxitos seguidos con el monitor en `DOWN` | Pasa a `UP` y cierra con `resolved_at` = hora del **primer** éxito |
| Un fallo aislado | Queda en el historial y cuenta para uptime, sin incidente |
| Pausar o cambiar URL o método con incidente abierto | Se cierra con `PAUSED` o `CONFIG_CHANGED` y se reinician las rachas |
| Resultado anterior a `last_checked_at` | Se guarda, pero no cambia el estado |

Los umbrales son constantes del servidor en el MVP (2 y 2). Con intervalo de 5 minutos, una caída se confirma en unos 5 minutos desde el primer fallo.

- **Ventaja:** evita incidentes por fallos sueltos de red.
- **Desventaja:** retrasa la detección y no capta caídas muy breves.
- **Alternativa:** adelantar la segunda comprobación a los 30 s. Detecta antes, pero introduce muestras irregulares en el uptime.

Limitación: con un único punto de comprobación, un problema de red del proveedor puede parecer una caída del sitio.

## 11. Seguridad y SSRF

El riesgo central es que un usuario registre una URL que apunte a servicios internos (red privada de Railway, metadatos de la nube, la propia base de datos). El principio es **denegar por defecto**.

### 11.1 Validación de la URL (al guardar y en cada comprobación)

- Solo `http:` y `https:`.
- Puertos permitidos: 80, 443, 8080 y 8443.
- Sin usuario ni contraseña en la URL. Longitud máxima 2048.
- Análisis con la clase `URL` estándar, que normaliza formas decimales, hexadecimales y octales de una IP.
- Se rechazan `localhost`, nombres de una sola etiqueta y los sufijos `.localhost`, `.local`, `.internal` y `.home.arpa`.

### 11.2 Direcciones

Se usa `ipaddr.js` y solo se admite el rango **unicast global**. Todo lo demás se bloquea:

| Bloqueado | Ejemplos |
|---|---|
| Loopback y "esta red" | `127.0.0.0/8`, `0.0.0.0/8`, `::1`, `::` |
| Privadas | `10/8`, `172.16/12`, `192.168/16`, `fc00::/7` |
| Link-local (incluye metadatos) | `169.254.0.0/16`, `fe80::/10` |
| CGNAT | `100.64.0.0/10` |
| Multicast, broadcast, reservadas, documentación, *benchmarking* | |
| Mecanismos de transición | 6to4, Teredo, NAT64 |

- Las direcciones IPv4 mapeadas en IPv6 (`::ffff:a.b.c.d`) se desenvuelven y se evalúan como IPv4.
- Lista de bloqueo adicional para direcciones de metadatos que son técnicamente públicas (por ejemplo `168.63.129.16`).

### 11.3 DNS rebinding

Validar el DNS y conectar después deja una ventana en la que la respuesta puede cambiar. Se cierra así:

1. La petición usa `node:http` o `node:https` con una función `lookup` propia.
2. Esa función resuelve, valida **todas** las direcciones (si alguna no es pública, falla) y entrega al socket las mismas direcciones que validó. No hay segunda resolución.
3. `lookup` contempla la opción `all: true` que Node usa al elegir entre IPv4 e IPv6.
4. Node **no llama a `lookup` cuando el host es una IP literal**: ese caso se valida por separado antes de conectar. Tiene prueba propia.
5. Sin reutilización de conexiones (`agent: false`), para que cada comprobación vuelva a validar.

`Host` y SNI conservan el nombre original, y la verificación de certificados permanece activa.

### 11.4 Redirects

Seguimiento manual, máximo 5. Cada salto repite las validaciones de 11.1 a 11.3. El plazo total es único para toda la cadena.

### 11.5 No ser un proxy abierto

- Solo `GET` y `HEAD`.
- El usuario no define cabeceras ni cuerpo.
- El cuerpo de la respuesta se descarta (conexión cerrada tras las cabeceras): no se almacena ni se devuelve.
- El usuario solo ve código, latencia y categoría de error; nunca mensajes internos, IP resueltas ni contenido.
- No existe ningún endpoint que haga una petición de forma síncrona y devuelva el resultado.
- `User-Agent` identificable de Hum, con URL de contacto configurable.

### 11.6 Límites de frecuencia y recursos

| Límite | Valor inicial |
|---|---|
| Intervalo mínimo | 60 s |
| Monitores por usuario | 10 |
| Monitores por usuario y host | 3 |
| Monitores totales | 500 |
| Status pages por usuario | 3 |
| Comprobar ahora | 1 cada 30 s por monitor |
| Login y registro | 10 intentos por 15 min e IP |
| Usuarios totales | 50 |
| API general | 120 peticiones por minuto e IP |
| Cabeceras de respuesta | 16 KB |
| Cuerpo de petición a la API | 32 KB |

El límite por IP es en memoria: vale con una sola instancia de `web`. Con varias, habría que moverlo a la base de datos.

### 11.7 Aislamiento del worker

- Proceso separado, sin puertos expuestos y sin variables que no necesite.
- La red privada de Railway es accesible desde cualquier servicio del proyecto, así que **la defensa real es el guard de aplicación**, no la red.
- Endurecimiento previsto en la fase 12: un rol de PostgreSQL para el worker sin acceso a `user` (salvo lo imprescindible) ni a `session`.
- No hay variable de entorno ni opción que desactive el guard. Las pruebas inyectan otra política por código, desde un arranque de test que no forma parte de la imagen.

### 11.8 Protección de endpoints

- **Contraseñas:** `scrypt` de `node:crypto` (N=2^15, r=8, p=3), sal por usuario, comparación en tiempo constante. Mínimo 10 caracteres.
- **Sesiones:** token aleatorio de 32 bytes, guardado como SHA-256. Cookie `HttpOnly`, `Secure`, `SameSite=Lax`, 30 días.
- **CSRF:** en toda petición que modifica datos, `Origin` debe coincidir con `APP_ORIGIN` y el contenido debe ser JSON.
- **Autorización:** toda consulta filtra por `user_id`.
- **Cabeceras:** `helmet` con CSP restrictiva.
- **XSS:** React escapa por defecto; no se usa HTML sin escapar, tampoco en status pages.
- **Status pages:** nunca exponen URL, hostname, email ni mensajes de error.
- **Registro:** sin verificación de email se puede saber si un correo ya está registrado. Se mitiga con el límite de frecuencia y `ALLOW_REGISTRATION=false`. Turnstile (opcional) frena los bots y `MAX_USERS` limita las cuentas; si Cloudflare no responde, el registro se rechaza.

### 11.9 Riesgo residual

Alguien puede usar Hum para comprobar si un puerto permitido responde en un host público, o para dirigir tráfico periódico a un tercero. Las cuotas y el intervalo mínimo lo acotan, pero no lo eliminan.

## 12. Gestión de errores

| Situación | Comportamiento |
|---|---|
| Entrada no válida | 400 o 422 con códigos por campo |
| No autenticado / recurso ajeno | 401 / 404 |
| Error no previsto en la API | 500 genérico con `requestId`; detalle solo en logs |
| Fallo del sitio monitorizado | Resultado `ok = false` con `error_type` |
| Fallo propio durante una comprobación | `error_type = INTERNAL`; no afecta a uptime ni incidentes |
| Base de datos caída | `/health/ready` falla; el job se reintenta; el scheduler reintenta en el siguiente tick |
| Worker parado | El dashboard muestra un aviso si el último latido tiene más de 60 s |
| Error en el frontend | *Error boundary* por sección y estados explícitos de carga, vacío y error |

Logs en JSON a stdout con `requestId` o `jobId`, sin contraseñas, tokens, cookies ni *query strings* de las URL monitorizadas.

## 13. Testing

| Nivel | Herramienta | Qué cubre |
|---|---|---|
| Unitario | Vitest | Guard SSRF, máquina de incidentes, cálculo de uptime, esquemas Zod |
| Integración | Vitest + PostgreSQL real | API, permisos, scheduler, procesado de resultados |
| Extremo a extremo | Playwright | Recorridos principales y accesibilidad básica |

### Casos pedidos

| Área | Casos | Nivel |
|---|---|---|
| Disponibilidad HTTP | 200, 204, redirect a 200 | Integración con servidor local de prueba |
| Timeouts | Sin respuesta, respuesta lenta, plazo agotado entre redirects | Integración |
| Errores de conexión | Puerto cerrado, DNS inexistente, conexión cortada, certificado inválido | Integración |
| Respuestas no exitosas | 404, 500, 301 sin `Location`, bucle de redirects | Integración |
| Ejecución de jobs | Deduplicación, repetición idempotente, monitor borrado o pausado, resultado obsoleto | Integración |
| Detección de incidentes | Un fallo no abre; dos abren; dos éxitos cierran; pausa cierra; nunca dos abiertos | Unitario e integración |
| Uptime | Sin datos, pausas, `INTERNAL`, manuales, bordes de hora y de día UTC, truncado | Unitario e integración |
| SSRF | Cada rango de 11.2, IP literales en varios formatos, IPv4 mapeada, DNS que devuelve pública y privada, rebinding, redirect a privada, puerto y protocolo no permitidos | Unitario e integración |
| Permisos | Otro usuario no lee, edita ni borra; sin sesión; `Origin` ajeno; status page sin publicar | Integración |

- El checker recibe la política de direcciones y el resolutor DNS como parámetros, para simular rebinding sin depender de Internet.
- **Ninguna prueba sale a Internet.**
- La fase 6 no se conecta al scheduler hasta que las pruebas SSRF pasen.
- CI en GitHub Actions: tipos, Vitest con PostgreSQL y Playwright.

## 14. Despliegue

```mermaid
flowchart LR
  G[GitHub main] --> B[Build de la imagen Docker]
  B --> M[Pre-deploy: prisma migrate deploy]
  M --> W["Servicio web: node src/web.ts"]
  B --> K["Servicio worker: node src/worker.ts"]
  W --> P[("PostgreSQL de Railway")]
  K --> P
```

- Node 24 ejecuta el TypeScript del servidor directamente, sin paso de compilación. En local, `tsx`.
- Una imagen, dos servicios con distinto comando de arranque, una réplica cada uno.
- Las migraciones solo se ejecutan en el *pre-deploy* de `web`. Como el worker puede arrancar antes o después, cada migración debe ser compatible con la versión anterior.
- *Healthcheck* de `web` en `/health/ready`; el worker usa política de reinicio y el latido en base de datos.
- Conexión a PostgreSQL por la red privada, con un *pool* pequeño (unas 5 conexiones por proceso más las de la cola).
- El dominio `hum.pierooof.dev` es un CNAME de Cloudflare con el proxy activado, como el resto de proyectos. No hace falta un Worker.
- El límite de peticiones usa `X-Real-IP`, que Railway reescribe con la IP del visitante.
- Las copias de seguridad, programadas y manuales exigen el plan Pro de Railway; en Hobby hay que usar `pg_dump`.

**Coste estimado.** Railway cobra por uso: aproximadamente 10 USD por GB de RAM y 20 USD por vCPU al mes, más 0,05 USD por GB de salida, y el plan Hobby cuesta 5 USD con 5 USD de uso incluidos. Con unos 0,5 a 0,6 GB entre `web`, `worker` y PostgreSQL, el total rondaría 5 a 8 USD al mes. Son cifras por confirmar en [railway.com/pricing](https://railway.com/pricing) antes de desplegar; conviene fijar un límite de gasto.

## 15. Variables de entorno

| Variable | Proceso | Defecto | Uso |
|---|---|---|---|
| `DATABASE_URL` | web, worker | obligatorio | Conexión PostgreSQL |
| `APP_ORIGIN` | web | obligatorio | Origen permitido (CSRF y cookies) |
| `PORT` | web | `3000` | Railway la inyecta |
| `NODE_ENV` | ambos | `development` | |
| `LOG_LEVEL` | ambos | `info` | |
| `ALLOW_REGISTRATION` | web | `true` | Cerrar el registro |
| `MAX_USERS` | web | `50` | Tope de cuentas |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | web | ninguno | Turnstile en el registro; van juntas |
| `WORKER_CONCURRENCY` | worker | `20` | Comprobaciones simultáneas |
| `MAX_MONITORS_PER_USER` | web | `10` | Cuota |
| `MAX_MONITORS_TOTAL` | web | `500` | Cuota global |
| `RAW_RETENTION_DAYS` | worker | `14` | Retención de resultados |
| `CHECKER_USER_AGENT` | worker | `Hum/1.0` | Identificación saliente |

Se validan con Zod al arrancar; si falta una obligatoria, el proceso no inicia. El repositorio incluirá `.env.example` y nunca secretos.

## 16. Riesgos técnicos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Fallo en la defensa SSRF | Acceso a servicios internos | Denegar por defecto, batería de pruebas, revisión de seguridad antes de desplegar |
| Crecimiento de `check_result` | Disco y consultas lentas | Retención, agregados, borrado por lotes; particionar si hace falta |
| Worker caído sin que nadie lo note | Huecos en los datos | Latido, aviso en el dashboard, reinicio automático |
| Falsos positivos por un solo origen | Incidentes incorrectos | Umbral de 2 fallos; multirregión más adelante |
| Muchos timeouts simultáneos | Retraso en la cola | Concurrencia configurable, deduplicación, medir el retraso |
| La cola compite con la aplicación | Latencia en la API | Retención corta de jobs; plan de migración a BullMQ |
| Abuso del registro abierto | Coste y tráfico a terceros | Cuotas, límites, tope de usuarios, Turnstile, cierre del registro |
| Versiones recientes (Prisma 8, TypeScript 7) | Incompatibilidades | Fijar Prisma 7 y la última versión de TypeScript compatible con el resto, con lockfile |
| Diferencia entre Node local (22.22) y despliegue (24) | Fallos solo en producción | CI y Docker en Node 24; probar en la imagen antes de desplegar |
| Sin recuperación de contraseña | Cuentas inaccesibles | Documentado; llega con el proveedor de correo |

## 17. Alternativas tecnológicas

| Área | Elegido | Alternativas | Por qué no |
|---|---|---|---|
| Cola | pg-boss | BullMQ; tabla propia con `SKIP LOCKED` | Redis añade un servicio; la tabla propia obliga a escribir reintentos y expiración |
| Programación | `next_check_at` + tick | Un *cron* o job repetible por monitor | Sincronizar miles de programaciones con el CRUD es más frágil |
| Tiempo real | *Polling* | SSE, WebSockets | Los datos cambian como mucho cada minuto |
| Sesiones | Cookie + tabla | JWT; proveedor externo | JWT complica la revocación; el proveedor externo oculta una parte que el portfolio debe mostrar |
| Cliente HTTP del checker | `node:http` / `node:https` | `fetch`, `undici`, `axios` | Se necesita controlar `lookup` y redirects sin dependencias |
| Series temporales | Tabla + agregados | TimescaleDB, ClickHouse | Más infraestructura de la que pide el volumen |
| Frontend | SPA con Vite | Next.js | El stack pide React y Express; el panel privado no necesita SSR |
| i18n | Diccionarios tipados + `Intl` | `react-i18next`, `FormatJS` | Dos idiomas y textos cortos |

## 18. Justificación de decisiones

| Decisión | Motivo | Ventajas | Desventajas | Alternativa |
|---|---|---|---|---|
| Monolito con dos procesos | Aislar las comprobaciones sin sistema distribuido | Simple, un repositorio, fallos separados | Comparten base de datos y despliegue | Un solo proceso (más barato, sin aislamiento) |
| Express sirve la SPA | Un origen y un servicio menos | Sin CORS, cookies sencillas | El frontend no va en CDN | Hosting estático aparte |
| Cola en PostgreSQL | Volumen bajo y consistencia transaccional | Menos operación y coste | Carga extra en la BD | BullMQ + Redis |
| Agregar al escribir | Evita un job de agregación | Métricas al día, sin recálculos | Más trabajo por resultado; corregir histórico exige recalcular | Job periódico |
| Uptime por comprobaciones | Explicable y verificable | Cálculo barato | Limitado por el intervalo | Uptime por duración |
| Umbral de 2 fallos y 2 éxitos | Equilibrio entre ruido y rapidez | Menos falsos positivos | Detección más lenta | Confirmación rápida a los 30 s |
| Guard SSRF en `lookup` | Cierra la ventana de rebinding | Validación y conexión usan la misma IP | Código delicado | Proxy de salida dedicado (más robusto, más infraestructura) |
| Solo GET y HEAD | Evitar uso como proxy | Superficie mínima | No sirve para APIs con autenticación | Cabeceras configurables y cifradas, más adelante |
| `scrypt` nativo | Sin dependencia nativa | Estándar y disponible | Argon2id es la primera recomendación de OWASP | `@node-rs/argon2` |
| Retención 14 días / 13 meses | Controlar disco conservando tendencias | Volumen acotado | Sin detalle individual antiguo | Retención por plan |

### Dependencias previstas

| Dependencia | Para qué |
|---|---|
| `express` 5, `helmet`, `express-rate-limit` | API, cabeceras y límites |
| `@prisma/client` y `prisma` 7 | ORM y migraciones |
| `pg-boss` 12 | Cola |
| `zod` 4 | Validación compartida |
| `ipaddr.js` | Clasificación de direcciones IP |
| `react` 19, `react-router`, `@tanstack/react-query` | Interfaz, rutas, datos con *polling* |
| `tailwindcss` 4, `recharts` 3, `lucide-react` | Estilos, gráficas e iconos |
| `vite` 8, `typescript`, `vitest`, `@playwright/test`, `tsx` | Desarrollo y pruebas |

Las versiones exactas se fijan en la fase 1.

## 19. Roadmap

Cada fase termina con sus pruebas en verde, commit y push.

| Fase | Contenido | Entregable |
|---|---|---|
| 1. Análisis | Este documento, repositorio y herramientas base | Plan revisado; monorepo que compila y CI |
| 2. Arquitectura | Esqueleto `web` y `worker`, configuración, logs, healthchecks | Los dos procesos arrancan |
| 3. Modelo de datos | Esquema Prisma, migraciones, índices, Docker Compose | Base de datos reproducible |
| 4. Autenticación | Registro, sesión, cuenta, rutas privadas, i18n | Un usuario entra y ve su panel vacío |
| 5. CRUD de monitores | API, formularios, cuotas, validación de URL | Gestión completa de monitores |
| 6. Comprobación | Guard SSRF y checker, aislados y probados | Pruebas SSRF y HTTP en verde |
| 7. Asíncrono | Cola, scheduler, consumidores, apagado ordenado | Comprobaciones periódicas sin duplicados |
| 8. Métricas | Agregados, uptime, gráficas, detalle del monitor | Dashboard con datos reales |
| 9. Incidentes | Máquina de estados y timeline | Caídas y recuperaciones registradas |
| 10. Status Pages | Gestión y vista pública | URL compartible |
| 11. Testing | Recorridos Playwright, accesibilidad, rendimiento, revisión de seguridad | Informe sin bloqueantes |
| 12. Despliegue | Dockerfile, Railway, rol de BD, límites de gasto | Producción, tras tu confirmación |

Las pruebas unitarias y de integración se escriben **en cada fase**; la fase 11 completa el extremo a extremo.

**Después del MVP, en este orden:** alertas por webhook y email, recuperación de contraseña, aviso de caducidad de certificados, varias regiones de comprobación.

## 20. Criterios de aceptación

- [ ] Un usuario se registra, inicia sesión y solo ve sus datos.
- [ ] Crea un monitor y obtiene el primer resultado en menos de su intervalo más 30 s.
- [ ] Edita, pausa, reanuda y elimina monitores; uno pausado no genera comprobaciones.
- [ ] Cada resultado muestra hora, código, latencia y tipo de error.
- [ ] Repetir un job no duplica resultados ni contadores.
- [ ] Con el proceso `web` bajo carga de comprobaciones, la API mantiene p95 < 300 ms.
- [ ] Dos fallos seguidos abren un único incidente; dos éxitos lo cierran.
- [ ] Uptime de hoy, 7 y 30 días coincide con un conjunto de datos de referencia; sin datos muestra "—".
- [ ] Ninguno de los casos SSRF de la sección 13 llega a abrir una conexión.
- [ ] Una status page publicada se ve sin sesión y no revela URL ni datos de cuenta; sin publicar responde 404.
- [ ] La interfaz funciona completa en inglés y español, y desde 360 px.
- [ ] Todo se puede usar con teclado y el estado se distingue sin color.
- [ ] Reiniciar `web` o `worker` no pierde datos ni programación.
- [ ] Vitest y Playwright pasan en CI.

## 21. Anexo: diseño de interfaz

### Dirección

- **Producto:** dice a un desarrollador si sus sitios responden y desde cuándo.
- **Carácter:** exacto, sereno, atento.
- **Mundo:** la sala de máquinas. Hum es el zumbido de una máquina que funciona.
- **Idea:** cada sitio es una cuerda. Vibra mientras responde y se corta cuando cae.
- **Firma:** la placa esmaltada con sus cuerdas. Verde si todo funciona, roja si algo ha caído, gris si no hay datos o está en pausa.
- **Lectura de una cuerda:** más ondas significa respuesta más rápida. Recta: esperando. Punteada: en pausa. Cortada: caída. En la página pública todas tienen las mismas ondas, porque la latencia no se publica.

### Sistema

| Elemento | Decisión |
|---|---|
| Fondo / superficie / línea | `#E4E8E6` / `#FAFBFB` / tinta al 13 % |
| Texto principal / secundario / atenuado | `#14201D` / `#43504C` / `#586561` |
| Estado | correcto `#14795A`, caído `#BD2C1C`, atención `#995A00`, siempre con forma propia |
| Tema oscuro | Fondo `#0F1513`, superficie `#19211E`, tinta `#E8EDEB`. Sigue al sistema hasta que se elige; el cambio se extiende en círculo desde el botón |
| Placa | verde `#0D4A3C`, roja `#98230F`, gris `#3A4541`; `.plate` redefine los tokens, así que lo que va dentro se adapta solo |
| Acción principal | Verde esmalte con texto blanco; dentro de una placa, al revés |
| Tipografía | Archivo variable; ensanchada al 118 % en titulares, cifras con `tabular-nums` |
| Espaciado y radios | Rejilla de 4 px; 4 px en controles, 8 px en placas y paneles |
| Movimiento | Las cuerdas suenan al llegar datos y paran en menos de 5 s; el resto, 150 ms. Quietas con `prefers-reduced-motion` |

Los pares de texto cumplen AA (4,5:1) y los bordes de los campos, 3:1 sobre su superficie.

No hay degradados, brillos, pantalla de carga ni WebGL: es una herramienta de trabajo.

### Pantallas

```text
Dashboard
┌──────────────────────────────────────────────────────────┐
│ Hum  [Monitors] Incidents  Status pages     Name  Log out│
│ ┌──────────────────────────────────────────────────────┐ │
│ │ Monitors                               [Add monitor] │ │
│ │ 1 site is down                                       │ │
│ │ ───────────────────────╮  ╭───────────────────────── │ │
│ │ ∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿ │ │
│ └──────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ API      ▼ Down   ▮▮▮▮▮▮▮▮▮▮▯▯     503       99.12%  │ │
│ │ Website  ● Up     ▮▮▮▮▮▮▮▮▮▮▮▮     182 ms    100%    │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

| Pantalla | Contenido |
|---|---|
| Dashboard | Placa con el estado global y una cuerda por sitio, lista de monitores ordenada con las caídas primero |
| Detalle de monitor | Estado y duración, uptime (hoy, 7 y 30 días) con cobertura, gráfica de latencia, tira de latidos, incidentes, historial |
| Incidentes | Timeline agrupado por día, abiertos arriba |
| Status Pages | Editor y vista previa |
| Status Page pública | Veredicto global en una frase, monitores con barras diarias (90 días) e incidentes recientes |

En móvil la navegación se pliega, las filas se apilan y la tira muestra menos marcas en vez de encogerlas.
