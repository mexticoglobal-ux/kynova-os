# Evaluación de pasarelas para KYNOVA — 3 de diciembre de 2026

## Recomendación ejecutiva

| Uso                                         | Opción recomendada                   | Alcance documentado                                                                                                                             | Antes de activarla                                                                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Membresías KYNOVA con tarjeta en Costa Rica | **dLocal**, como candidato principal | Visa/Mastercard y otras tarjetas en Costa Rica; USD o CRC; recurrencia, reembolsos y disputa de contracargos documentados                       | Alta comercial de KYNOVA, oferta/fees, credenciales sandbox y producción, política de reservas/liquidaciones y prueba con sandbox                                                                                      |
| Cobro cripto                                | **MakaPay**                          | API para enlaces de pago y webhooks; fondos a wallet; varios tokens/redes                                                                       | Contrato/merchant verificado, llaves separadas por entorno, webhook verificado y conciliación; no ofrecerlo como cargo automático recurrente                                                                           |
| Billetera alternativa                       | **PayPal**                           | APIs de Orders y Subscriptions, con webhooks para pago completado, reembolso y reverso; Costa Rica aparece como país con envío/recepción/retiro | Confirmar en la cuenta comercial que subscriptions, pagos internacionales y liquidación están habilitados; sandbox y oferta de fees                                                                                    |
| Alternativa local para tarjetas             | **Tilopay**                          | Checkout y planes de suscripción descritos en la guía pública; capacidades y webhooks dependen del producto contratado                          | Comparar oferta con dLocal y solicitar contrato, sandbox y verificación de origen. Su documentación indica que se confirme el estado del pago con la API antes de tomar una decisión irreversible basada en un webhook |

**Decisión propuesta:** iniciar onboarding técnico/comercial con dLocal para tarjeta y MakaPay para cripto; dejar PayPal como método opcional al confirmar que la cuenta de Nova/KYNOVA permite suscripciones en Costa Rica. Solicitar oferta de Tilopay como comparación local. No contratar ni cambiar fondos hasta revisar tarifas, reservas, tiempos de liquidación, reembolsos y disputa.

## Flujos financieros separados

1. **Ingresos de KYNOVA:** la empresa compra una membresía KYNOVA. Billing registra la orden, el proveedor, el pago confirmado, los fees, reembolsos/reversos y neto. Partners calcula la comisión elegible a partir del pago confirmado y conserva la retención de 7 días.
2. **Cobros de una empresa cliente:** la empresa usa KYNOVA para cobrarle a sus compradores. Esos fondos son de esa empresa, requieren su propia configuración de merchant/liquidación y no son ingreso de KYNOVA ni una comisión del programa Partners.
3. **Referidos del proveedor:** cualquier comisión que MakaPay u otro proveedor pague a KYNOVA por referir comercios va en una atribución/ingreso separado; no se mezcla con las comisiones que KYNOVA debe pagar a sus partners.

## Requisitos técnicos comunes antes de producción

- Órdenes server-side ligadas a tenant, suscripción/plan, importe y moneda esperados; identificador opaco y único.
- Firma del webhook validada según el proveedor, límites de cuerpo, timestamps/ventana contra repetición, idempotencia por evento y por pago.
- Confirmar importe, moneda, merchant, estado final y orden consultando al proveedor cuando su firma no sea suficiente.
- Nunca activar una membresía desde la página de retorno del navegador; solo tras un evento verificado y conciliado.
- Ledger append-only que capture bruto, moneda, tarifa, neto, refund, contracargo, timestamp, estado y referencia externa.
- Sandbox aislado, pruebas de eventos duplicados/desordenados, fallos, reembolsos y disputa; llaves en Secrets Manager por entorno.
- No guardar PAN/CVV de tarjetas. Usar checkout hospedado o tokenización del proveedor.
- Credenciales, webhook real, contrato, liquidación bancaria y prueba de punta a punta pendientes. **Ningún proveedor queda listo para cobrar por esta evaluación.**

## Fuentes oficiales

- dLocal, métodos y capacidades para Costa Rica: https://docs.dlocal.com/docs/costa-rica
- PayPal, países y funciones disponibles para pagos: https://developer.paypal.com/payouts/supported-features
- PayPal, webhooks de suscripciones, pagos completados, reembolsos y reversos: https://developer.paypal.com/docs/subscriptions/reference/webhooks/
- MakaPay, API de pagos cripto y webhooks: https://makapay.io/es/integrations/api/
- MakaPay, productos y enlaces de pago: https://makapay.io/es/products/
- Tilopay, documentación de webhooks, recurrencia y verificación: https://tilopay.com/developers/api/webhooks
- Tilopay, guía de checkout y suscripciones: https://admin.tilopay.com/files/es_tilopay_payfac_user_guide.pdf

**Límites de la evaluación:** las funciones publicadas no confirman elegibilidad de nuestra cuenta, aprobación comercial ni tarifa negociada. Las tarifas deben obtenerse por escrito de cada proveedor antes de estimar margen neto. Esta nota no habilita pagos, no crea cuentas y no contiene credenciales.
