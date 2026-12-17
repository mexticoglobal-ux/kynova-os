# ADR-0045: Respuestas de NEX por WhatsApp con aprobación humana

- Estado: Propuesto para el entorno de desarrollo
- Fecha: 2026-12-05

## Decisión

NEX prepara un borrador desde el último mensaje de texto entrante. Un miembro con permiso de escritura puede editarlo y solicitar aprobación. Solo un propietario o administrador puede aprobarlo. La aprobación vuelve a comprobar en una sola transacción la empresa, conversación abierta, mensaje entrante más reciente, conexión activa, identidad del destinatario y ventana de atención de WhatsApp.

La decisión aprobada registra el mensaje como `queued` y crea una fila de outbox con clave idempotente. No se llama a Meta y no se marca como enviado.

## Límites de esta fase

- Las migraciones solo existen en el repositorio. Las pruebas de SQL más recientes pasaron en un PostgreSQL 16 temporal; no se aplicaron ni verificaron en Supabase.
- Hay un consumidor programado del outbox y un adaptador de Meta en el código local. En Preview el consumidor está explícitamente desactivado (`NEX_WHATSAPP_SENDER_ENABLED=false`); no ejecuta envíos hasta habilitarse.
- Las palabras de baja conocidas se comprueban en el último mensaje, pero no hay una preferencia persistente de exclusión. Antes de habilitar envío se requiere persistir y respetar bajas, implementar reintentos/idempotencia del proveedor, estados de entrega y auditoría operativa.
- La ventana de WhatsApp y la aprobación vencen juntas; al vencer, el endpoint devuelve `expired` y no crea la tarea.

## Seguridad

- Las funciones requieren permiso de escritura para proponer y rol administrador para decidir.
- Los RPC se conceden solo a usuarios autenticados; las funciones verifican autorización en PostgreSQL.
- Las conversaciones de contacto no se pueden modificar mediante el RPC genérico de mensajes.
- La fila de outbox y el mensaje aprobado se crean atómicamente, con idempotencia por conversación y mensaje entrante.

## Consecuencias

La bandeja puede mostrar el camino real de NEX —borrador, edición, revisión, aprobación y cola— sin afirmar que hubo envío. La ejecución del consumidor sigue desactivada hasta aplicar las migraciones al proyecto correcto, configurar y verificar credenciales por empresa, y realizar una prueba controlada con Meta.

## Ampliación local de 2026-12-05: bajas y ciclo del outbox (el estado del ADR no cambia)

Migración `20261205161320_nex_whatsapp_consent_outbox.sql` (borrador; no aplicada a ningún proyecto remoto).

- **Baja persistente por empresa:** solo cuenta un mensaje entrante que ENTERO sea una palabra o frase de baja (sin distinguir mayúsculas, acentos, puntuación ni emoji). Se guarda en `whatsapp_opt_outs` por empresa y hash del número, para que sobreviva a la anonimización del contacto, y se añade la retirada a `consent_records`. El hash es seudonimización, no anonimato.
- **Efecto:** vence las aprobaciones pendientes, cancela lo que está en cola e impide redactar, pedir, aprobar, encolar y reclamar. **No existe forma de levantar una baja:** requiere una decisión propia.
- **Outbox (funciones solo de servidor):** reclamo con arriendo, como máximo cinco intentos con espera creciente, resultados idempotentes y estados de entrega que solo avanzan. Un resultado desconocido, incluido un arriendo vencido, **no se reintenta solo**: el mensaje pudo salir. Antes de entregar se vuelven a comprobar baja, ventana, estado, cuenta y destinatario.
- **Webhook:** además de los textos entrantes, registra los estados de entrega firmados (identificador, estado y código numérico de Meta). Necesita esta migración: sin ella, una notificación de estado responde 503.
- **Auditoría:** cambios del outbox sin el texto, el número ni el token de reclamo; el registro de acciones usa frases fijas y códigos.
- **Consumidor local:** `creator-worker.ts` reclama el outbox cada minuto en Preview y usa `NEX_WHATSAPP_SENDER_ENABLED` como compuerta, apagada por defecto. Envía solo texto aprobado, y un resultado desconocido nunca se reintenta automáticamente. No se ha probado en el Worker desplegado.
- **Credenciales/adaptador:** el código local verifica acceso al número con Meta, cifra el token por empresa y envía texto aprobado. No hay credenciales reales cargadas, plantillas ni prueba real con Meta.
- **Sigue pendiente:** aplicar migraciones en Supabase y correr una prueba controlada de extremo a extremo. La idempotencia evita duplicados dentro de KYNOVA; WhatsApp no ofrece una llave de idempotencia, por eso lo desconocido queda para revisión de una persona.
