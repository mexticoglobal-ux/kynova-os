# ADR-0037: Paquetes comerciales: suscripción, periodos y asignaciones de consumo sobre el presupuesto existente

| Campo              | Valor                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Estado**         | Implementación parcial: esquema y planes iniciales conectados solo en Supabase de desarrollo; presupuesto de IA ligado al periodo pagado; sin proveedor de pagos activo |
| **Fecha**          | 2026-11-26                                                                                                                                                              |
| **Decisores**      | Jeffrey Hernandez                                                                                                                                                       |
| **Etiquetas**      | datos · tenancy · coste · ia · seguridad · concurrencia                                                                                                                 |
| **Sustituye a**    | — (amplía ADR-0036)                                                                                                                                                     |
| **Sustituido por** | —                                                                                                                                                                       |

## Contexto

ADR-0036 limita el consumo de IA por empresa y **mes UTC** (`ai_budget_periods`), con reservas atómicas, un tope de llamadas y la regla «sin asignación, presupuesto 0». Eso sirve para una prueba, no para vender un paquete: el paquete tiene **su propio periodo** (desde la fecha de inicio hasta la misma fecha del mes siguiente), un plan contratado, pagos, mejoras, rebajas y cancelaciones, y el consumo debe liquidarse contra el periodo en que se reservó aunque termine después de renovar.

**Reglas comerciales aprobadas (2026-11-26):**

- Periodo de la fecha de inicio a la misma fecha del mes siguiente, conservando la **fecha ancla** y las reglas de meses cortos (29, 30, 31) documentadas en STATE.
- **Zona horaria fijada en la suscripción**; renovación a las 00:00 locales; cambiar el perfil no mueve el periodo.
- **Periodo pagado que termina sin renovación confirmada (o pago fallido) — regla vigente desde 2026-11-27, que sustituye a la anterior de «conservar trabajo manual»:** se **suspende el acceso operativo y las automatizaciones**; siguen disponibles el **inicio de sesión** y la opción de **reactivar**. **No se borra nada por falta de pago** (su plazo de conservación queda pendiente). No se concede otra asignación.
- **Reactivación:** un pago **confirmado** después de una interrupción abre un **ciclo nuevo** cuya **ancla es la fecha local de ese pago**. **No se cobra ni se concede consumo por el intervalo suspendido.** Una renovación pagada **antes** del vencimiento **conserva el calendario vigente**. Los ciclos y periodos anteriores son **historial** y **no se sobrescriben**. Un evento tardío de un pago anterior **no cambia el ancla**: decide el instante de **confirmación del pago**, no el de llegada de la notificación.
- **Mejora:** exige aceptar el precio y el consumo adicional. **Rebaja:** en la próxima renovación. **Cancelación:** detiene la renovación y mantiene lo pagado hasta el final del periodo.
- **El consumo incluido no se acumula.** Las recargas tienen condiciones independientes, todavía pendientes.

**Catálogo comercial vigente (decisión del propietario, 2026-11-27):** Starter US$249/mes; Professional US$599/mes; Business desde US$1,500/mes; Enterprise por cotización personalizada. El precio de Business es un mínimo de referencia, no un máximo.

**Catálogo comercial vigente (confirmado por el propietario):** Starter US$249/mes; Professional US$599/mes; Business US$1,500/mes como precio base; Enterprise por cotización personalizada. La prueba de KYNOVA acordada es de 2 días.

**Programa de Partners vigente (ADR-0019, matriz confirmada):** comisión recurrente de 5–10 % según clientes referidos activos que están pagando; se paga por un máximo de 12 meses por cliente elegible. Tres meses sin pago eliminan permanentemente la elegibilidad de ese cliente. Cada factura espera 7 días por reembolsos, reclamos y contracargos. La comisión Partner no es un reparto genérico del 20 % ni una tarifa aprobada para todos los tipos de Partner; ventas, implementación, consultoría, tecnología e inversión se acuerdan por proyecto hasta aprobar términos separados.

**Objetivo financiero:** el propietario busca que KYNOVA conserve el 80 % de la cuota. Este es un objetivo de negocio, no un margen neto medido. Se sustituye cualquier reparto general anterior 80/20 del ecosistema y no se usa una bolsa fija del 20 % para gastos ni para Partners. Antes de afirmar rentabilidad se deben conciliar por separado los pagos recurrentes de Partners, comisiones de pago, costos reales de IA e infraestructura, soporte, impuestos, reembolsos y contracargos. No se han medido todos esos costos ni se ha conectado una pasarela real.

**Pendiente financiero:** medir el costo de servicio por tenant y periodo y definir formalmente si el objetivo del 80 % se calcula antes o después de las comisiones de Partners. Mientras se mide, presentar las cuotas y reglas de Partners como precios y condiciones comerciales; no afirmar margen neto ni rentabilidad verificada.

**Aún no decidido:** prestaciones/cantidades incluidas por plan, presupuesto de IA, uso por canal, proveedores y pasarelas de pago. No deducirlos del precio ni activar cobros con este cambio.

## Problema

¿Dónde se guardan suscripción, versión del plan, ancla, periodos y asignaciones, y cómo se conceden y se consumen sin duplicar saldo, sin que el cambio de mes UTC lo altere y sin que ningún intento facturable salga sin reserva?

## Criterios de decisión

- Reutilizar ADR-0036 (reserva atómica, liquidación real, tope de llamadas) antes de crear mecanismos nuevos.
- Todo lo comercial se **persiste y asigna desde el servidor**; el navegador nunca fija plan, periodo ni cantidades.
- **Idempotencia por construcción** (restricciones únicas), no por cuidado del código.
- RLS por empresa; el cliente solo ve sus prestaciones y su saldo, nunca costes internos ni margen.
- No se decide proveedor de pagos ni cantidades de prestación por plan en este ADR. El catálogo y el objetivo de margen vigentes quedaron registrados arriba por decisión del propietario.

## Decisión

### 1. Dónde se persiste (migración futura; todas con `tenant_id` y RLS; escritura solo `service_role`)

| Tabla                                                                | Contenido                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan_versions` (catálogo de la plataforma, inmutable al publicarse) | código y versión del plan, vigencia y **prestaciones visibles** (`entitlements`). Los valores son de la decisión comercial.                                                                                                                                                                                                                                                                                                                 |
| `subscriptions`                                                      | empresa, `plan_version_id`, **`timezone` (fija para toda la suscripción)**, `status` (`active`, `suspended`, `cancel_at_period_end`, `ended`), `pending_plan_version_id` (rebaja en la próxima renovación). **Una suscripción viva por empresa** (índice único parcial). **No guarda el ancla**: cada ancla pertenece a un ciclo.                                                                                                           |
| `subscription_cycles` (historial, **solo de añadir**)                | `subscription_id`, `cycle_index`, **`anchor_date`** (la fecha local del pago confirmado que lo abrió; **inmutable**), `activated_at` (instante de la confirmación), `activation_provider` y `activation_payment_id`, `paid_periods` (solo crece). **`unique (subscription_id, cycle_index)`**; un ciclo nuevo solo puede abrirse **después** de que terminó el tiempo pagado del anterior. **Los ciclos anteriores nunca se sobrescriben.** |
| `billing_periods`                                                    | `cycle_id`, `period_index` (0, 1, 2… dentro del ciclo), `starts_at` y `ends_at` (`timestamptz` calculados en el servidor; **el primer periodo de un ciclo empieza en `activated_at`**, no en la medianoche anterior), `plan_version_id` **con el que se concedió**. **`unique (cycle_id, period_index)`.**                                                                                                                                  |
| `payment_events` (bandeja de entrada, sin proveedor fijado)          | `provider`, `external_event_id`, **`payment_id`** (la identidad del pago o del cobro en el proveedor), tipo, huella del contenido, **estado** (`received`, `pending`, `applied`, `ignored`, `rejected`), motivo y `period_index` esperado. **`unique (provider, external_event_id)`** (deduplica el evento).                                                                                                                                |
| `ai_allocation_grants` (libro **solo de añadir**)                    | `period_id`, `kind` (`included`, `upgrade_delta`, `top_up`), **`provider`, `payment_id` y `concept`** (qué se concedió: p. ej. el periodo incluido _n_), importes por clase de función. **`unique (provider, payment_id, concept)`** (un pago concede un concepto **una sola vez**, lleguen los eventos que lleguen) y **`unique (period_id) where kind = 'included'`** (un solo incluido por periodo).                                     |

Las fechas **no** se guardan como «la próxima renovación»: se derivan de la ancla con una **función pura** (`private.period_bounds(anchor, tz, n)`, con espejo en TypeScript y una tabla de casos: 29, 30 y 31, bisiestos y cambios de horario). El periodo _n_ empieza a las 00:00 locales del día ancla (recortado al último día de un mes corto) y termina donde empieza el _n + 1_.

### 2. Un pago confirmado concede una única asignación

Una función `grant_period_from_payment` (`security definer`, solo `service_role`) que el servidor llama **después de verificar la firma del evento** (la verificación depende del proveedor, aún sin elegir):

1. `insert into payment_events … on conflict (provider, external_event_id) do nothing`: un evento **repetido** se reconoce y no hace nada más. Pero un mismo pago suele generar **varios eventos distintos** (creado, confirmado, factura pagada, actualizado…): por eso la deduplicación del evento **no basta**; la que garantiza el consumo es la **identidad del pago y el concepto concedido** (paso 4).
2. `select … for update` de la suscripción: **serializa** los eventos concurrentes de una empresa.
3. **Clasifica el pago por su instante de CONFIRMACIÓN** (el que informa el proveedor, no el de llegada de la notificación) con la función pura `classifyConfirmedPayment`: **primera activación** (sin historial), **renovación** (confirmado hasta el instante, inclusive, en que termina el tiempo pagado: siguiente periodo del mismo ciclo, mismo calendario y misma ancla) o **reactivación** (confirmado después: ciclo nuevo con ancla en la fecha local de ese pago). Una notificación tardía de un pago confirmado a tiempo **sigue siendo una renovación y no mueve el ancla**. **Precisiones:** (a) la **fecha local** del pago solo fija el **día ancla**; el primer periodo del ciclo empieza en el **instante** de la confirmación, así que **no hay acceso retroactivo** ni se descuentan las horas anteriores (un pago a las 19:00 cubre de 19:00 a las 00:00 locales del mismo día del mes siguiente; desde entonces, de medianoche a medianoche); (b) **que un mismo pago nunca abra otro ciclo, aunque llegue por eventos distintos, NO lo garantiza la función pura**: lo garantiza la persistencia con `unique (provider, payment_id, concept)` comprobada **antes** de clasificar (**pendiente**; evaluar dos veces un pago ya aplicado contra el historial que lo contiene daría «renovación»); (c) `paidAhead` **solo marca**: no concede asignaciones ni cambia ciclos mientras su política siga pendiente. Un evento de renovación con un índice mayor que el esperado queda **pendiente**, no se salta periodos.
4. `insert into billing_periods … on conflict (subscription_id, period_index) do nothing returning`: **solo quien inserta continúa**; crea el grant `included` y las filas de presupuesto en la misma transacción, con `(provider, payment_id, concept)`.
   La **restricción única es el árbitro final**: dos eventos **distintos del mismo pago**, dos pagos distintos que apunten al mismo periodo, o el mismo evento mil veces en paralelo, producen **una** asignación (si el segundo pago es un cobro duplicado real, queda `ignored` con su motivo y se marca para reembolso: decisión comercial pendiente). Un evento que no concede nada (reembolso, contracargo, actualización) **nunca crea un grant**. **Eventos adelantados, tardíos y desordenados** (sin número de secuencia; nada se abandona y nada bloquea):

- **No existe `sequence_no` ni se usa el orden de llegada como orden de pagos.** Cada pago se identifica por `(provider, payment_id, concept)` y se **clasifica por el instante de su confirmación** contra lo ya guardado: **primera activación**, **renovación** (confirmado entre el inicio del último periodo y el fin del tiempo pagado, inclusive), **reactivación** (confirmado después), **adelantado** (`paid_ahead`: dentro del tiempo pagado pero **antes** del inicio del último periodo, es decir, el siguiente ya está pagado) o **tardío** (`late`: confirmado **antes** de que empezara el ciclo vigente, notificado después de que otro pago ya lo abriera).
- **Adelantado y tardío quedan `pending` con su motivo y su obligación**: **no conceden, no cambian ciclos ni mueven el ancla y no bloquean a ningún otro pago.** Un pago fallido, un evento rechazado o un evento que nunca llega tampoco bloquean nada. Qué se hace con un pago adelantado o tardío (aplicarlo, acreditarlo o reembolsarlo) es una **decisión pendiente**; no existe un reintento automático porque su clasificación no cambiaría sola.
- **Límite conocido:** el resultado depende de lo que ya se conoce cuando llega cada pago. Si el pago confirmado el 12 de febrero llega **antes** que el confirmado el 20 de enero (que lo habría hecho renovación), el primero abre un ciclo nuevo y el segundo queda tardío para revisión: nunca se reescribe el historial ni se mueve el ancla. Eliminar ese caso exige un dato que hoy no se inventa (p. ej. la obligación que el proveedor asigna a cada pago) o una ventana de espera; ambas son decisiones pendientes.
- **Ya aplicado o antiguo** (índice menor que el esperado, o mismo `(provider, payment_id, concept)`): `ignored`, con motivo.
- **No aplicable** (suscripción cancelada o terminada, plan inexistente): `rejected`, con motivo, **visible** y no borrado.
- **Nunca se descarta en silencio:** todo evento termina en `applied`, `ignored` o `rejected`; un `pending` que supera un plazo (por definir) genera una **alerta** para revisión manual en lugar de quedar abandonado. Si falta el pago del periodo _n_, el del _n + 1_ espera: no se conceden dos periodos de golpe.

Pago fallido o sin renovación confirmada: **no se crea periodo ni grant** y el periodo vigente sigue hasta su `ends_at`; al terminar, la suscripción pasa a `suspended` (acceso operativo y automatizaciones **suspendidos**; inicio de sesión y reactivación disponibles). **Un pago confirmado después abre un ciclo nuevo** (reactivación); por el intervalo suspendido no se cobra ni se concede nada. Cancelación: `cancel_at_period_end` y no se concede el siguiente. Rebaja: la concesión del periodo siguiente usa `pending_plan_version_id`. Mejora: una función registra la **aceptación** (quién, el precio y el consumo adicional mostrados) y el consumo extra se concede como `upgrade_delta` **solo con el pago confirmado**, por el mismo camino.

### 3. Reservar cada intento antes de ejecutarlo y liquidar contra su periodo

- **Cada intento facturable** (reintento, respaldo, imagen, vídeo, **paso de una automatización**) tiene su **propia reserva previa**, con clave idempotente `(id de la petición, nº de intento)`. Se sustituye el tope fijo `maxProviderCalls = 1` por una comprobación `beforeAttempt` en el ejecutor que reserva y, si se rechaza, **no ejecuta**. Registrar después no basta.
- La reserva guarda el **`period_id` activo en ese instante**. La liquidación usa **el periodo de la reserva** (ya es así hoy con `period_start`): un intento que termina después de renovar **no toca** el periodo nuevo. Si un periodo cerrado se excede, queda como **sobrecoste interno** visible (`overage_micros`), nunca como cargo al periodo nuevo ni al cliente (decisión pendiente si se absorbe o se avisa).
- Reservas vencidas o retenidas siguen contando **en su periodo original** hasta conciliarse (ADR-0036).
- **Primera prueba de IA: se conserva el límite de UN intento por petición** (`maxAttempts = 1`, sin reintentos ni respaldo, tope de 30 llamadas). La capacidad futura de reservar por intento es **solo capacidad**: no habilita reintentos. Cuántos intentos admite cada función es una **política por función** (`max_attempts_per_request`), con valor 1 hasta que otra decisión aprobada y medida lo cambie; mientras tanto las guardas actuales (`maxProviderCalls = 1`) siguen vigentes y se mantienen sus pruebas.

### 4. Límites por empresa y por función; el mes UTC deja de intervenir

- Las cifras viven **por `period_id` comercial**, no por mes UTC: `private.ai_budget_period()` se sustituye por `private.active_period(tenant, now())`. El cambio de mes UTC **no concede saldo** ni **bloquea** un periodo comercial: ya no es una clave. **El presupuesto UTC de pruebas solo se usa con habilitación explícita de la empresa de prueba:** una tabla `ai_test_enablements (tenant_id, habilitado_por, motivo, desde, caduca)` que escribe solo el servidor. `active_period` recurre al mes UTC **únicamente** si existe una habilitación vigente para esa empresa; **una empresa sin suscripción y sin habilitación no recibe acceso automático** (no hay periodo activo y la reserva responde `no_budget`). Hoy el acceso depende de que la plataforma asigne un presupuesto UTC a mano; la habilitación hace esa decisión explícita, auditable y con caducidad. Se retira cuando haya suscripciones reales.
- **Por función:** una tabla hija `ai_budget_class_limits (period_id, class, limit_micros, max_calls, reservado, gastado…)` actualizada **en la misma transacción** que el total (orden de bloqueo fijo: total y luego clase), de modo que la reserva exige **ambos** límites.
- **Frecuencia y concurrencia:** `max_concurrent` (reservas vivas) y una ventana de ráfaga por clase, **nulos por defecto** (sin límite) hasta medirlos: permiten el uso concentrado legítimo y solo frenan abuso y errores.
- **Fin del tiempo pagado sin renovación confirmada:** no hay periodo activo, `reserve` responde `no_budget` y la suscripción pasa a **`suspended`**: se suspenden el **acceso operativo y las automatizaciones** (no reservan ni se ejecutan); siguen disponibles el **inicio de sesión** y la opción de **reactivar**. **No se borran datos por falta de pago.** Si el historial puede **consultarse o exportarse** durante la suspensión no está decidido (pendiente).

### 5. Incluido, recargas, costes internos y publicidad

- **Incluido vs recarga:** `kind` del grant. Las **recargas** tienen vigencia y orden de consumo propios (**pendientes**); mientras no estén decididas no se crea el tipo `top_up`.
- **Prestaciones visibles vs costes internos vs margen:** las prestaciones están en `plan_versions.entitlements` (lo que ve el cliente); el **coste real** está en `ai_usage_attempts` (lo informa el proveedor; se añadirá `cost_basis`: real o estimado) y en una tabla versionada de **precios del proveedor**; el **margen objetivo** vive en una tabla **solo de la plataforma** (`plan_economics`) sin acceso para tenants. El cliente consulta una vista con su saldo en la **unidad visible** (pendiente de decidir), sin importes internos.
- **Presupuesto publicitario:** **libro aparte** (`ad_budgets` con importe, duración y alcance **aceptados** por la persona), sin función que lo mezcle con el de IA.
- **Coste real, estimación y margen de reserva:** la reserva guarda su **margen** y se registra lo liberado al liquidar; nada estimado se presenta como real.

## Opciones consideradas

- **A. Ampliar `ai_budget_periods` con `period_id` comercial y tablas nuevas de suscripción (elegida):** reutiliza reservas, liquidación y tope; cambia la clave del periodo.
- **B. Un servicio de facturación externo que decida el saldo:** menos código propio, pero acopla el límite a un proveedor no elegido y a la red en cada reserva.
- **C. Mantener el mes UTC y prorratear:** simple, pero contradice la regla aprobada de periodo por ancla.

## Consecuencias

- **Positivas:** una sola mecánica de reserva y liquidación; idempotencia garantizada por la base; el cierre de periodo no depende de cron; sin saldo acumulado por diseño.
- **Negativas:** migración que toca la clave de `ai_budget_periods`; el ejecutor debe reservar por intento (más llamadas a la base).
- **Riesgos y mitigaciones:** eventos desordenados → índice esperado y cola pendiente; doble concesión → restricciones únicas y pruebas con sesiones paralelas; horario de verano → función pura con casos.

## Impacto en el framework

- **Reglas no negociables (`AGENTS.md` §7) afectadas:** tenancy (1), datos (3), secretos (6: el secreto del proveedor de pagos aún no existe), producción (11: nada se aplica sin aprobación).
- **RULES afectadas:** `data.md` y `ai.md` (límites de tokens y presupuesto por tenant).
- **Skills afectados:** `kyn-data` (migración, RLS, pruebas de aislamiento) y `kyn-ai`.
- **Módulos afectados:** `lib/ai/` (reserva por intento), `lib/db/` (acceso), Ajustes/Facturación (saldo visible, después).

## Plan de implementación (solo local, en este orden; ninguno es facturación real)

1. **Función de periodos y de ciclos** (hecha en TypeScript: `lib/billing-periods.ts` y `lib/billing-cycles.ts`) y su espejo en SQL, con su tabla de casos (29, 30, 31, bisiestos, 00:00 locales y cambios de horario). Sin base remota.
2. **Migración** — implementada localmente y aplicada solo al Supabase de desarrollo `kynova-spike-desechable` (versiones remotas `20261204021744` y `20261204021757`; no producción): `plan_versions`, `subscriptions`, `subscription_cycles`, `billing_periods`, `payment_events`, `ai_allocation_grants` y las funciones de servidor `create_plan_version`, `create_subscription`, `apply_payment_event` y `subscription_access` (la concesión es `apply_payment_event`; no existe una función `grant_period_from_payment` aparte). `supabase/tests/membership_payments.sql` pasó en el proyecto de desarrollo dentro de una transacción revertida; se confirmó que no dejó datos de prueba. Los pagos y planes de prueba son ficticios. **Diferencias con el diseño inicial, decididas al implementar:** (a) la suspensión se **deriva** de los periodos guardados (`subscription_access`), no es una columna que un temporizador deba cambiar; (b) **no hay `sequence_no`**: cada pago se identifica por `(provider, payment_id, concept)` y se clasifica por su instante de confirmación; (c) un pago adelantado o tardío queda pendiente sin conceder ni bloquear; (d) el espejo SQL de fechas se comprueba contra `lib/billing-periods.ts`; (e) rebajas, `top_up`, `upgrade_delta` y alertas por pendientes vencidos siguen pendientes.
3. **`reserve_ai_budget` por periodo activo** con retroceso al mes UTC solo para empresas sin suscripción, y límites por clase; pruebas: un intento que liquida tras renovar afecta al periodo original, y el cambio de mes UTC no concede ni bloquea.
4. **`beforeAttempt` por intento** en el ejecutor y en los pasos de automatización, con la ruta de texto como primera.
5. Después, y con aprobación: saldo visible (solo lectura), alertas y la conexión del proveedor de pagos.

## Plan de reversión

Antes de aplicar a una base remota: eliminar las tablas nuevas y volver a la clave por mes UTC. Después de conceder periodos reales, la reversión exige una migración de datos; por eso nada se aplica hasta aprobar este ADR.

## Verificación

- Pruebas SQL reales (como las de ADR-0036) con concurrencia: una asignación por (suscripción, periodo) pase lo que pase.
- Pruebas de que un intento sin reserva no se ejecuta y de que ninguna función de asignación o liquidación es ejecutable por `authenticated`.
- Pruebas de aislamiento: una empresa no ve suscripciones, periodos ni saldos de otra, y nunca ve costes internos ni margen.

## Decisiones que siguen faltando

**Qué se hace con un pago adelantado o tardío** (hoy quedan pendientes, sin conceder y sin bloquear) y quién lo resuelve · si el proveedor aporta la **obligación** que paga cada pago o si se usa una **ventana de espera** para no clasificar como reactivación un pago cuyo anterior aún no llegó · **plazo tras el cual un evento pendiente alerta** · **rebaja en la siguiente renovación**, `top_up` y `upgrade_delta` (sin implementar) · actualizar los datos de zona horaria del PostgreSQL local de pruebas (trae datos viejos de La Habana; en local la paridad omite esa zona **solo** con `kynova.parity_allow_stale_tz = on` y la CI exige los 129 casos) · **conexión de las asignaciones con `ai_budget_periods`** (hoy el libro de asignaciones NO alimenta el presupuesto de IA).

**Plazo de conservación de los datos** de una empresa suspendida y si el historial se puede **consultar o exportar** mientras tanto · cuál es el **instante de confirmación** fiable de cada evento (lo informa el proveedor) · qué hacer con un pago **adelantado** cuando el siguiente periodo ya está pagado · **Proveedor de pagos** y semántica de sus eventos (firma, reintentos, reembolsos, contracargos y qué hacer con un grant ya concedido) · **unidad visible** del consumo (dinero, créditos o tareas) y **clases de función** que cuentan · prestaciones, cantidades y presupuesto por clase (no antes de medir **tareas completas**) · **condiciones de las recargas** (vigencia, orden de consumo, reembolso) · **qué se hace con un exceso** en un periodo ya cerrado · **gracia** ante un pago retrasado y prueba gratuita · **prorrateo** en mejoras y cómo se muestra la aceptación · umbrales de **frecuencia/concurrencia** y de **alertas** (a medir) · impuestos y términos legales · cómo se informa al cliente cuando la generación se agota.

## Revisión

Antes de escribir la primera migración, y cuando se elija el proveedor de pagos.

## Referencias

- ADR-0036 (presupuesto persistente, reservas, tope de llamadas, frontera de confianza).
- `docs/STATE.md`: apuntes del 2026-11-25 sobre el control de consumo por paquete, la renovación (ancla y meses cortos) y publicación orgánica o con presupuesto.
- `lib/contracts/platform/billing-catalog.ts` y `billing-center.ts` (catálogo y cambios de plan **simulados en memoria**: no son la fuente persistente).
