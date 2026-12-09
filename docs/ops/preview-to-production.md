# Puerta de salida: Preview a producción

Estado revisado el 9 de diciembre de 2026. Este checklist distingue lo verificado en el Preview de desarrollo de lo que aún impide cobrar o enviar mensajes a clientes reales.

## Estado comprobado

- El Worker Preview existe en `kynova-os-preview.novamarketingstudiocr.workers.dev`. Producción y el dominio propio no se han publicado.
- El proyecto Supabase utilizado es el proyecto desechable de desarrollo `kynova-spike-desechable` (`hrridjfbrkewpengrmmh`), no producción.
- Las migraciones locales de WhatsApp de aprobación, consentimiento/outbox, reintentos, credenciales y provisión de cuenta se aplicaron al proyecto de desarrollo el 9 de diciembre. La prueba SQL de `whatsapp_replies` pasó dentro de una transacción que se revirtió; no se enviaron mensajes ni quedaron datos de la prueba.
- El chequeo Supabase no reportó hallazgos críticos. Reporta protección contra contraseñas filtradas desactivada y 39 funciones `SECURITY DEFINER` ejecutables por `authenticated`; cada función debe revisarse por su control interno y necesidad antes de producción. No revocar permisos en bloque.
- Las pruebas de pagos y Partners seleccionadas pasaron: 77 pruebas. TypeScript y ESLint enfocado deben seguir en verde en el commit final.

## Bloqueos para demostrar pagos/comisiones en Sandbox

Cloudflare Preview muestra el interruptor PayPal en `sandbox`, pero no tiene estos secretos de Preview: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`. Tampoco están los secretos de MakaPay. El endpoint de estado debe mostrar esos proveedores como no listos; no iniciar checkout ni afirmar que se verificó un pago.

El código calcula comisiones desde eventos de facturación, pero el camino desde la liquidación de la membresía de KYNOVA hasta el estado durable de Partners todavía no está conectado. Antes de conectarlo hacen falta atribución persistente al partner en el alta/orden y una clave idempotente que impida duplicar comisiones por webhooks repetidos. El plan de referidos de MakaPay es un programa separado y no se debe mezclar con Partners de KYNOVA.

## Bloqueos para WhatsApp E2E

No está configurado `META_APP_SECRET` en Preview ni se ha completado la conexión de la app de Meta, el número emisor, la URL de callback y el token de verificación. El envío permanece desactivado. No se debe quitar el consentimiento, la firma, la idempotencia ni el control de baja para hacer una demo.

Cuando Meta esté disponible, comprobar en Preview: verificación GET del callback, rechazo de firma incorrecta, ingreso de un texto firmado, deduplicación, baja `STOP`, creación de respuesta en outbox, aprobación, encolado, estado de entrega y cancelación tras baja. El envío solo se habilita después de completar las pruebas con un número de prueba autorizado.

## Go/no-go para producción

Marcar todos los puntos antes de publicar:

- [ ] Asociar credenciales de producción PayPal/MakaPay a secretos de producción, distintos de Sandbox, y probar verificación, idempotencia, conciliación, reversos y reembolsos.
- [ ] Implementar y probar la atribución partner → cliente → orden; comisión solo sobre pagos liquidados, límites de 12 meses/una semana y reglas de inactividad ya definidas.
- [ ] Revisar los 39 hallazgos `SECURITY DEFINER` función por función; resolver cada exposición no intencional y habilitar la protección de contraseñas filtradas.
- [ ] Completar el flujo WhatsApp de Meta con credenciales y número autorizados; probar consentimiento, firma, opt-out, duplicados y entrega; confirmar privacidad/retención.
- [ ] Configurar secretos y variables específicos de producción, URL pública y webhooks; confirmar que todos los proveedores apagados permanecen apagados hasta su revisión.
- [ ] Ejecutar CI completa, migraciones en orden, pruebas de aislamiento/RLS y build del Worker; comprobar alertas y plan de rollback.
- [ ] Hacer smoke test autenticado en el dominio final con un cliente piloto y monitorear errores, pagos y consumo de IA.

**Regla de despliegue:** los datos y secretos de `kynova-spike-desechable` y Cloudflare Preview son exclusivamente de desarrollo. No promover sus credenciales, datos ni configuración a producción.
