# ADR-0044: Cuotas de tareas y checkout de membresía

- **Estado:** Aceptado para implementación local y pruebas en Supabase de desarrollo
- **Fecha:** 2026-12-03
- **Decisor:** Jeffrey Hernandez
- **Relacionados:** ADR-0036, ADR-0037, ADR-0041 y ADR-0043

## Alcance aprobado

1. Cada periodo pagado de Starter, Professional y Business aplica simultáneamente el tope monetario mensual de IA (ADR-0043) y la cuota de 300, 3.000 o 15.000 tareas. Una tarea es una solicitud de NEX que usa el camino controlado de una sola llamada; reservas repetidas con la misma clave no descuentan dos veces. La cuota de tareas y el gasto monetario son contadores distintos.
2. El contador se reserva de forma atómica con el presupuesto monetario en la base. Si el proveedor no recibió la solicitud y la reserva se libera, también se devuelve la tarea. Un intento enviado o de resultado incierto conserva su tarea consumida, igual que el presupuesto comprometido.
3. El checkout cubre cobros de membresía de KYNOVA. MakaPay crea enlaces cripto con confirmación firmada. PayPal usa Orders de un solo pago: crea, redirige y captura en el servidor; una respuesta del navegador nunca concede acceso por sí sola. Ambas rutas permanecen apagadas hasta contar con credenciales de comercio y pruebas sandbox verificables.
4. No se declara que haya renovación automática mensual. El cliente inicia cada pago mensual hasta integrar y probar un producto recurrente específico del proveedor.
5. La pantalla BillingCenter actual permanece identificada como simulación y no simula una transacción real. El checkout autenticado es una API; las cuentas comerciales, credenciales, URL de retorno/webhook y pruebas sandbox son requisitos para activar el flujo.
6. El desembolso de comisiones Partner es un flujo distinto de cobrar la membresía. Este ADR no afirma que haya desembolsos a partners conectados; requiere cuenta de pagos, datos fiscales/bancarios, reglas de aprobación y conciliación.

### Presupuesto interno mensual de IA por cliente

El valor se almacena en microdólares (1 USD = 1.000.000 microdólares) y es un máximo de costo de IA para KYNOVA, no el precio de membresía ni un cobro al cliente:

| Plan         |                     Tope interno de IA | Tareas NEX por periodo pagado |
| ------------ | -------------------------------------: | ----------------------------: |
| Starter      |   3,684,000 microdólares = **US$3.68** |                           300 |
| Professional |   9,284,000 microdólares = **US$9.28** |                         3,000 |
| Business     | 23,700,000 microdólares = **US$23.70** |                        15,000 |

El cálculo comercial actual reserva 80% de la cuota como margen objetivo, hasta 10% para comisión partner, 5.4% + US$0.30 como supuesto de costo PayPal Costa Rica y 3% de operaciones. MakaPay puede tener una tarifa distinta; antes de activarlo hay que recalcular el tope según su tarifa escrita. Estos valores son guardas presupuestarias, no una predicción de gasto.

## Seguridad y límites

- El servidor obtiene los importes de su catálogo y los detalles de una orden persistida. No acepta precio, destino cripto ni resultado de pago del navegador.
- NEX no inicia pagos ni concede acceso; lo hace solo el ledger después de una confirmación verificable y conciliada con la orden.
- Migraciones, semillas y verificaciones remotas se limitan al proyecto de desarrollo `kynova-spike-desechable`. Nada se despliega ni se aplica a producción en este trabajo.
- No se guardan credenciales en el repositorio ni se emite un pago real.

## Estado de PayPal Sandbox verificado (2026-12-04)

- La configuración pública del entorno `preview` selecciona PayPal Sandbox y la URL HTTPS del Worker `kynova-os-preview`.
- El listado remoto de nombres de secretos de ese Worker no contiene `PAYPAL_CLIENT_ID` ni `PAYPAL_CLIENT_SECRET`. Por eso `/api/v1/billing/checkout` responde `not_configured` y no crea orden ni cargo.
- El secreto se debe guardar en el entorno activo del Worker `kynova-os-preview` (pestaña **Production** de ese Worker en Cloudflare). No corresponde al Worker distinto `kynova-os`, ni a la pestaña **Previews**.
- Antes de volver a probar hay que rotar el secreto Sandbox que se expuso accidentalmente, y después guardar el nuevo Client ID y Client Secret como secretos del Worker. No pegarlos en el chat, el repositorio ni `wrangler.jsonc`.
- El webhook del Worker es `https://kynova-os-preview.novamarketingstudiocr.workers.dev/api/v1/billing/webhooks/paypal`. Sus eventos requeridos para Orders son `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED` y `PAYMENT.CAPTURE.REFUNDED`; el servicio captura y concilia una aprobación verificada aunque el comprador no vuelva al navegador.
- Para activar esa captura automática faltan `PAYPAL_WEBHOOK_ID` y registrar el endpoint y los eventos en la app Sandbox. El ID y la URL no son secretos, pero el ID se guarda como secreto para validación. Mientras falte configuración, el endpoint responde 503 y no concede acceso.
