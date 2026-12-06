# ADR-0041: pagos MakaPay y confirmación de suscripciones

- **Estado:** Implementación parcial en código local y Supabase de desarrollo; proveedores apagados
- **Fecha:** 2026-12-01
- **Área:** Billing · Integraciones · Partners
- **Reemplaza:** ninguno

## Contexto

Billing ya tiene en local un ledger transaccional de pagos confirmados (`payment_events`) y una función que concede ciclos de suscripción idempotentemente. Partners ya calcula la comisión de KYNOVA por membresías pagadas. Sin embargo, no hay un proveedor conectado ni una relación persistente entre el `orderId` de una pasarela y la empresa/suscripción de KYNOVA. El Referral Center del cliente es otro programa: sus ventas no deben convertirse en pagos de membresías ni en comisiones de Partners.

MakaPay documenta enlaces de pago cripto, una dirección de billetera por pago y webhooks firmados. También anuncia facturas enviadas según calendario, que requieren que el pagador pague; no se interpreta eso como un cargo automático. El contrato de pagos recurrentes por API no está demostrado en la documentación pública revisada.

## Decisión propuesta

1. Añadir un adaptador de servidor `makapay` bajo `lib/integrations/`, sin dependencia nueva. La llave API y la llave de firma solo se leen por el Secrets Manager. El endpoint valida el cuerpo crudo firmado antes de interpretar JSON y nunca acepta `tenantId` o `subscriptionId` del webhook.
2. Persistir una orden de checkout opaca antes de llamar a MakaPay. La orden liga internamente `orderId`, tenant, suscripción, importe y token esperados, red, billetera receptora, vencimiento y estado. `orderId` es aleatorio y no contiene identificadores internos.
3. Al recibir un webhook, buscar la orden por su ID y comprobar firma, comercio, importe, token, red, vigencia y relación con la suscripción. Solo un `payment.completed` íntegro puede invocar `apply_payment_event`; fallidos, expirados, duplicados o inconsistentes no conceden acceso ni comisión.
4. El pago confirmado se registra primero en Billing. Partners recibe el evento de membresía pagada desde esa fuente y mantiene sus reglas aprobadas: tiers 5–10 %, elegibilidad durante 12 meses, pausa por falta de pago según la regla de tres meses y retención de siete días antes de liberar comisión. La comisión externa que MakaPay pudiera pagar por referidos queda en un ingreso/atribución distinto; no se inventa una tarifa ni se libera desde Partners.
5. Cada comercio recibe fondos en su propia billetera. La configuración de cobro para KYNOVA usa una billetera de KYNOVA. Una empresa cliente solo usa MakaPay cuando su destino y la titularidad de la billetera están configurados y verificados; nunca se mezcla la liquidación de clientes con ingresos de KYNOVA.
6. La primera fase prepara órdenes y conciliación webhook en Development/Preview. El esquema ya se aplicó únicamente a `kynova-spike-desechable`; el checkout está en código local. No activa producción ni inicia pagos: faltan planes/versiones y cuotas aprobadas, credenciales del comercio, cableado de la pantalla y prueba del proveedor.

## Modelo de orden propuesto

La nueva persistencia server-only debe contener, como mínimo: `id`, `tenant_id`, `subscription_id`, `provider`, `order_id`, `amount_minor`, `currency_or_token`, `chain_id`, `merchant_wallet`, `status`, `expires_at`, `provider_payment_id`, `paid_at`, `created_at` y `updated_at`. Restricciones únicas para `order_id` y para la identidad de pago del proveedor; claves foráneas compuestas por tenant; RLS habilitado con acceso de cliente denegado salvo vistas de lectura aprobadas; escrituras solo por funciones explícitas del Backend Core.

Los importes se comparan en unidades exactas (sin `float`). No se confía en una URL de retorno del navegador, en el texto de descripción del pago ni en un evento `payment.completed` sin firma y conciliación con la orden almacenada.

## Alternativas descartadas

- **Confiar en el `orderId` del webhook sin orden almacenada:** no permite verificar qué tenant, cuota, token o suscripción debía recibir ese pago.
- **Aceptar `tenantId`/`subscriptionId` desde MakaPay:** permitiría atribuir pagos a otra empresa.
- **Habilitar por la pantalla de éxito del checkout:** un retorno del navegador no prueba una liquidación en cadena.
- **Usar Partners para el plan de referidos de MakaPay o de clientes:** mezcla beneficiarios, fuentes y reglas distintas.
- **Prometer cargos automáticos mensuales:** la documentación revisada respalda creación de enlaces e invoices programadas, no cargos automáticos recurrentes desde la API de payment links.

## Consecuencias y pendientes

- Las migraciones `20261204021744` y `20261204021757` y la prueba transaccional de aislamiento/pagos se ejecutaron solo en Supabase de desarrollo. No se ejecutaron en producción.
- El esquema de firma y los nombres exactos de los eventos deben confirmarse con un payload de prueba oficial antes de aceptar pagos reales.
- La tarifa pública consultada muestra 1 % + US$0.10; la integración anuncia los primeros 30 pagos gratis. Confirmar tarifa y disponibilidad en el panel antes de activar el merchant.
- No se encontró documentación pública verificable del programa de referidos de MakaPay. Su comisión, atribución, periodo y pago quedan fuera de este ADR hasta que MakaPay lo confirme por escrito o en el panel.
- MakaPay cubre cripto; no sustituye una pasarela de tarjetas ni demuestra auto-cobro recurrente.

## Evidencia externa consultada

- [API de MakaPay](https://makapay.io/es/integrations/api/)
- [Productos e invoices programadas](https://makapay.io/es/products/)
- [Tarifas publicadas](https://makapay.io/es/pricing/)
- [Documentación técnica](https://docs.makapay.io/)

## Implementación local de 2026-12-03 (el ADR sigue Propuesto)

- **Persistencia (aplicada solo en desarrollo):** `membership_checkout_settlements` crea `membership_orders` y `membership_settlements`, la vista `membership_reconciliation` y tres funciones solo de servidor. Un pago coincidente con su orden se entrega a `apply_payment_event` (ADR-0037); lo que no coincide queda registrado y no concede acceso. Reembolsos, contracargos y reversos se registran y **no** retiran acceso: esa política falta.
- **Proveedores:** el webhook `POST /api/v1/billing/webhooks/[provider]` responde 503 salvo que el proveedor esté nombrado en `KYNOVA_MEMBERSHIP_PROVIDERS` y configurado. MakaPay: enlace y webhook en código. PayPal: solo verificación y lectura de captura/reembolso. Tilopay y dLocal: sin adaptador, deshabilitados. Requisitos por proveedor en `lib/integrations/payments/providers.ts`.
- **Checkout en código local:** `POST /api/v1/billing/checkout` exige sesión y rol owner/admin, toma el precio del catálogo del servidor y almacena la orden antes de solicitar el enlace. MakaPay permanece apagado salvo activación explícita, cuenta configurada y declaración `MAKAPAY_TOKEN_CURRENCY=USD`. No se ofrece PayPal checkout aún.
- **Pendiente:** definir y medir cuotas presupuestarias e inicializar el catálogo de planes y suscripciones; conectar la pantalla de facturación al checkout; guardar eventos de membresía para Partners (el puente puro no está conectado; faltan además los eventos de mora y cancelación); limitar peticiones del webhook; cobros de cada empresa a sus propios clientes (fuera de este ADR).
- **Observado en Partners, sin cambiarlo:** un segundo `payment.reversed` sobre una comisión ya pagada crea otro ajuste de recuperación. Quien conecte el puente debe marcar los reversos ya guardados.

## Endurecimiento local de 2026-12-05 (sin proveedores conectados)

- **PayPal:** la orden se compara con la almacenada (importe, moneda, intención `CAPTURE`, referencia nuestra) **antes** de capturar. Lo capturado pasa siempre al ledger, que registra una diferencia como `mismatch` en vez de perderla. Una captura que PayPal retiene (`PENDING`) no cuenta como cobro, y un evento `PAYMENT.CAPTURE.COMPLETED` sin estado `COMPLETED` tampoco. La página de aprobación debe ser la del entorno de la orden.
- **Reintentos:** el ledger compara un hash de los **hechos** del pago (evento, pago, orden, importe, moneda, activo, comisión), no de los bytes recibidos. Un reenvío con otra marca de tiempo o distinto orden de campos es un repetido, no un `conflict` que el proveedor reintentaría sin fin; si cambian los hechos, el hash cambia y se rechaza.
- **Cobertura:** el webhook, el checkout y la captura tienen pruebas de ruta con datos ficticios: una notificación sin verificar no llega nunca a la base, no activa una membresía y no da paso a una comisión (el puente a Partners sigue sin conectarse y solo lee lo que el ledger aplicó).
- **Sigue pendiente:** límite de peticiones en el webhook (necesita estado compartido); reversos y disputas de PayPal (se responden 501 para que queden visibles); un evento cuya `custom_id` no coincide con la orden ligada responde 503 y PayPal lo reintenta hasta rendirse.

### Contrato de MakaPay que NO se pudo confirmar

Todo lo siguiente sale de la guía pública revisada el 2026-12-03 y **no** se ha comprobado con un pago ni con un payload oficial. No se ha inventado ningún valor:

1. Cabecera `X-Signature` y fórmula `SHA-256(cuerpo + llave)` (no es HMAC). Si MakaPay envía un prefijo `sha256=`, el código lo tolera, pero no está documentado.
2. Nombres de eventos (`payment.completed`, `payment.failed`, `payment.expired`) y campos del cuerpo, incluidos `transactionHash` y `timestamp` en milisegundos.
3. Unidades de `amount`: el código exige un decimal de hasta 8 decimales en unidades del token; si MakaPay informara unidades mínimas, un pago correcto se registraría como `mismatch`.
4. Tipo de `chainId` (número o texto) y forma del token nativo.
5. Si reintenta entregas fallidas, cuántas veces y con qué cuerpo; no se documenta una ventana de tiempo contra repeticiones.
6. Si `payment.completed` implica confirmaciones suficientes en cadena; cómo se informan pagos parciales, de más o de menos.
7. La petición de creación (`POST https://app.makapay.io/api/payments`, cabecera `x-api-key`, respuesta `{ url }` bajo `/pay/`).
8. No hay comisión en la notificación ni reembolsos o contracargos documentados: de MakaPay no llegarán ajustes.
