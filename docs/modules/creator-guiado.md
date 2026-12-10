# Creator Studio guiado (canal sin rostro con NEX)

> Estado (2026-11-28): **piloto local** en la rama `feat/creator-studio-guided`; el Worker aún no se ha desplegado. Ambas migraciones y sus pruebas SQL de aislamiento/lease están aplicadas/verificadas en `kynova-spike-desechable`, sin tareas fixture persistentes. Las dos Cloudflare Queues de Preview existen y están vacías, pero no están enlazadas a un Worker desplegado. La generación real continúa apagada hasta completar evals, proveedor, presupuesto y activación explícita.

## Promesa de producto

El cliente paga para que NEX haga el trabajo y deja listo su canal en menos de 10 minutos: NEX investiga y recomienda, prepara el paquete, la persona elige y aprueba, y NEX produce y sigue el avance. Nunca se prometen ingresos. Conectar YouTube, publicar, gastar o activar un servicio de pago requiere aprobación explícita.

## Flujo actual

| Paso         | Qué hace la persona                                                                                   | Qué entrega el prototipo                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 1. Elige     | Un clic en la recomendación por defecto (o elige otra, la edita o propone la suya con solo el nombre) | Nicho, formato, narración y cadencia                                                                                      |
| 2. Aprueba   | Un clic en **Aprobar paquete y ejecutar**; revisar el detalle es opcional                             | Estrategia, calendario de 4 semanas y videos con idea, título, descripción, guion, concepto de miniatura y plan           |
| 3. Ejecución | Mira el estado y, si la base está instalada y la IA habilitada, pide los guiones                      | **Pedido local** separado de la tarea durable; botón de generación secuencial por video, resultados guardados por empresa |

## Criterios de Jeffrey (2026-11-27)

1. Temas, horas, prioridad, voz propia y personalización son **opcionales**; nada bloquea y no se piden aportes manuales.
2. Voz sintética por defecto; texto en pantalla o voz propia como opciones. Ningún nicho exige la voz del cliente ni la considera en el orden.
3. Un canal no es vender: la monetización es opcional, no se asumen productos ni ventas propias, y no se impone ninguna vía.
4. **Sin evidencia inventada.** Mientras no haya investigación real no se muestran demanda, competencia, potencial de ingresos, puntuaciones, actualizaciones simuladas ni métricas de ejemplo.
5. Editar algo aprobado le quita la aprobación y hay que volver a aprobar.

## Real frente a demostración

| Capacidad                                                                               | Hoy                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recomendación                                                                           | **Regla fija** (temas, horas, tema sensible, esfuerzo supuesto) sobre seis ideas escritas a mano (`lib/creator-plan-demo.ts`)                                                                                  |
| Cadencia                                                                                | Regla: sin horas, 2 videos/semana si el esfuerzo supuesto es de hasta 3 h; 1 si es mayor                                                                                                                       |
| Paquete                                                                                 | **Plantillas** (`lib/creator-plan.ts`); lo que debe ser real figura «NEX · pendiente»                                                                                                                          |
| Edición, aprobaciones, guardado                                                         | Real, solo en el navegador (`localStorage`, sin tenant)                                                                                                                                                        |
| Ejecutar                                                                                | En modo demo solo anota localmente; con sesión, pide la tarea durable y habilita generación de guiones solo tras superar las puertas de configuración                                                          |
| Tarea durable en el servidor                                                            | Migración y funciones implementadas; aplicada y validada en `kynova-spike-desechable`; ninguna tarea de prueba quedó persistida                                                                                |
| Guiones con IA                                                                          | Ruta implementada sobre `lib/ai/creator.ts`; requiere evals aprobadas, prompt activo, proveedor, presupuesto y activación de una empresa. Prompt sigue en borrador, así que **no llama al modelo actualmente** |
| Investigación, redacción con IA, voz, video, miniaturas, edición, métricas, publicación | **No existen**                                                                                                                                                                                                 |
| Criterios de monetización                                                               | Leídos el 2026-11-27 de la ayuda oficial; no se actualizan solos                                                                                                                                               |

## Tarea de ejecución (ADR-0039, Propuesto)

- Migración `supabase/migrations/20261128014853_creator_execution_tasks.sql`: tabla `creator_execution_tasks` y función `request_creator_execution`. Lectura por RLS para miembros; alta solo por la función, para quien puede escribir; una tarea por empresa y contenido (hash calculado en la base).
- `GET`/`POST /api/v1/creator/executions` con `lib/db/creator-executions.ts` y `lib/contracts/creator-execution.ts`. Sin la migración responde 503 `not_provisioned`; sin Supabase, 503 `not_configured`.
- Con sesión, la aprobación crea una tarea durable por empresa y contenido aprobado; después envía solo IDs a Cloudflare Queues. El Worker reclama la tarea con lease y procesa los guiones en segundo plano. El estado se consulta desde la tarea de la empresa. Este flujo todavía no está activo en Preview porque el Worker no se ha desplegado/enlazado.
- Sin migración, la API responde `503 not_provisioned`. Con ella instalada, la generación sigue bloqueada mientras falten evals verdes, prompt activo, proveedor, presupuesto o activación de empresa.
- `20261130234742_creator_retry_blocked_tasks.sql` permite que una nueva aprobación vuelva a encolar la misma tarea si se detuvo en una puerta de configuración; conserva los guiones ya guardados y no duplica la fila.
- El endpoint rechaza la creación durable antes de insertar cuando el prompt no está activo/evaluado, no existe el binding AI o no coincide la activación del tenant. La aprobación local del paquete permanece visible.
- El Worker genera únicamente texto de guion por ahora. La investigación de nichos, voz, video, miniaturas y publicación no están implementadas. El flujo de tareas estará disponible en Preview al desplegar el Worker y enlazar las Queues; la generación seguirá bloqueada hasta superar las evals y activar proveedor, presupuesto y empresa de prueba.
- La prueba SQL cubre aislamiento, idempotencia, permisos directos y guardado del servidor. Supabase Security Advisor informa el RPC autenticado como `SECURITY DEFINER` (diseño intencional: comprueba `auth.uid()` y `private.can_write`); el RPC de guardado queda reservado a `service_role`.
- Pendiente: desplegar el Worker y comprobar los bindings de Queue en Preview; terminar evals del prompt, elegir proveedor, aprobar presupuesto y activar una empresa ficticia. Todavía no se ha hecho ninguna llamada a un modelo.

## Reutilizable en el repositorio

- `lib/ai/`: proveedores, presupuesto persistente y llamada controlada (ADR-0012, 0016, 0036). **Apagada**; sin prompts para canales.
- Conexión de YouTube de solo lectura (ADR-0038): **no conectada** y sin permisos de Analytics.
- Estudio manual v0 en `/marketing`: sigue igual y no comparte videos con este flujo (unificar al persistir).

## Lo que falta para hacerlo real

| Falta                                                                                                                         | Requiere                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Investigación con fuentes y fecha (YouTube Data API y tendencias por validar) y su refresco programado (no hay cron ni colas) | ADR, credenciales, presupuesto                                              |
| Evaluar el prompt, elegir proveedor y fijar el presupuesto por guion                                                          | `kyn-ai`, proveedor y gasto aprobados                                       |
| Habilitar generación real de guiones                                                                                          | Evals en verde, proveedor, presupuesto y activación de una empresa ficticia |
| Orquestación 24/7 más allá de esta cola de guiones, con investigación y producción de medios                                  | Decisión, proveedores, infraestructura y límites de autonomía               |
| Voz, video, miniaturas, edición                                                                                               | Elegir herramientas, costo y derechos                                       |
| Persistencia de calendario, videos y aprobaciones más allá de la tarea de ejecución ya creada                                 | `kyn-data`, ADR                                                             |
| Métricas reales (permiso de YouTube Analytics) y ajuste del plan                                                              | Ampliar ADR-0038                                                            |
| Pruebas del flujo e idiomas (hoy solo español)                                                                                | Trabajo pendiente                                                           |

## Cumplimiento a vigilar (ayuda oficial, leída el 2026-11-27)

- Programa de Partners: 1.000 suscriptores y además 4.000 horas válidas en 12 meses o 10 millones de vistas válidas de Shorts en 90 días, entre otros requisitos. La página anuncia cambios desde el 2027-02-01. Fuente: https://support.google.com/youtube/answer/72851
- No monetiza contenido masivo o de plantilla sin aporte original (que NEX debe aportar), ni personajes de IA presentados como expertos humanos en salud, leyes, finanzas o política. Fuente: https://support.google.com/youtube/answer/1311392

## Código

`app/(app)/marketing/creator/` · `app/api/v1/creator/executions/` · `lib/db/creator-executions.ts` · `lib/contracts/creator-execution.ts` · `lib/ai/creator.ts` · `prompts/marketing/channel-script.md` · `lib/contracts/creator-plan.ts` · `lib/creator-plan.ts` · `lib/creator-plan-demo.ts`
