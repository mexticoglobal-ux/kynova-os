# WhatsApp: entrada de mensajes de texto y preparación de NEX

> Estado (2026-12-02): la migración `20261202003416_whatsapp_inbound_conversations` está aplicada en el proyecto de desarrollo `kynova-spike-desechable`. El webhook firmado convierte mensajes de texto en contacto, identidad, conversación y mensaje, y marca el evento procesado. Una prueba sintética contra Supabase verificó creación, deduplicación, reutilización del hilo y lectura del historial; el fixture se limpió al terminar. En esta revisión no se confirmó un despliegue del Worker ni la conexión de la app/número de Meta.

## Ruta real de conexión de Nova

**No usar el Centro de cuentas personal para registrar el número de WhatsApp Business Platform.** Añadir `+506 7240-9291` como teléfono de inicio de sesión de Facebook/Meta y que falle el SMS no conecta Nova con NEX; no bloquea el código ni debe seguirse reintentando desde esa pantalla.

1. En Meta for Developers, abrir la app comercial de KYNOVA y agregar el producto **WhatsApp**. En la configuración de WhatsApp, seleccionar o crear la cuenta de WhatsApp Business de Nova.
2. Completar la incorporación del número comercial en WhatsApp Manager/API Setup. Meta debe verificar que se controla el número. Registrar ahí `+506 7240-9291`; no basta con tenerlo en el perfil personal. Si Meta no permite registrarlo, resolver primero el estado o la propiedad del número en WhatsApp Manager/soporte de Meta.
3. Anotar en el gestor seguro los identificadores que Meta muestra: **Phone Number ID**, **WABA ID** y **App ID**. El formulario de KYNOVA solicita el token de acceso para comprobar el Phone Number ID contra Graph API y lo guarda cifrado; nunca se pega en el chat ni en el repositorio. El token no habilita envíos por sí mismo.
4. Con el alta de KYNOVA, guardar en el Worker `META_APP_SECRET` y `SUPABASE_SERVICE_ROLE_KEY`, y una URL pública HTTPS en `KYNOVA_PUBLIC_BASE_URL`. Ya no se usa un `WHATSAPP_VERIFY_TOKEN` global: cada cuenta genera el suyo.
5. Un propietario o administrador completa el alta en Centro de integraciones. KYNOVA devuelve una vez el callback HTTPS y el token de verificación; pegarlos en la configuración del webhook de Meta y suscribir `messages`. La URL incluye la llave de enrutamiento por empresa; no copiarla a registros ni documentos públicos. La firma HMAC de Meta sigue siendo obligatoria.
6. Enviar un mensaje real de prueba al número comercial y confirmar que aparece una vez en la bandeja NEX. Comprobar deduplicación y que el borrador indique claramente si salió de IA o del resguardo. Hasta activar el proveedor y aprobar sus evaluaciones, se espera el texto de resguardo.

Meta documenta la [incorporación y registro de números](https://developers.facebook.com/docs/whatsapp/cloud-api/phone-numbers/) y la [verificación/suscripción de webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/). Los nombres de pantallas pueden cambiar; el dato decisivo para la integración es el Phone Number ID de WhatsApp Business Platform, no el número guardado en el Centro de cuentas.

### Qué estará funcionando al terminar esos pasos

- **Entrada:** webhook Meta firmado → Supabase de desarrollo → contacto, conversación y mensaje → bandeja NEX.
- **Preparación:** NEX puede mostrar el historial y proponer un borrador. Hoy la ruta IA permanece cerrada por prompt `draft`, evaluaciones pendientes y ausencia de presupuesto activado; entrega un borrador de resguardo.
- **Envío:** el clon ya contiene un consumidor programado, un adaptador de texto aprobado y almacenamiento cifrado de credenciales. El consumidor de Preview está apagado (`NEX_WHATSAPP_SENDER_ENABLED=false`), por lo que aprobar un borrador ahora **no lo envía**. No se ha probado el Worker desplegado ni una entrega real a Meta.

## Qué hace

`GET` y `POST /api/v1/inbound/whatsapp` (la ruta fija tiene prioridad sobre `/api/v1/inbound/[provider]`, que sigue respondiendo 501 para los demás proveedores).

- **GET:** devuelve el desafío de verificación de Meta solo si el modo es `subscribe`, el token coincide (comparación en tiempo constante) y el desafío es un valor simple.
- **POST:** comprueba el tamaño, luego la **firma** `X-Hub-Signature-256` (HMAC-SHA256 del cuerpo con el secreto de la app), luego el contenido. La base resuelve la empresa por la llave de URL y, de forma atómica, crea o reutiliza el contacto y el hilo, guarda el mensaje, marca el evento como procesado y elimina duplicados. Estados de entrega y mensajes que no son texto se cuentan como ignorados y no se guardan.
- Sin firma válida no se toca la base y no se revela si una llave existe. Una llave desconocida, un proveedor distinto o una cuenta inactiva responden igual (403).
- La base resuelve la empresa por el hash SHA-256 de la llave de la URL (`?key=`), nunca por el remitente, y descarta repetidos por cuenta y evento. Un duplicado responde 200 para que Meta deje de reintentar; un fallo de la base responde 503 para que reintente.

## Lo que se guarda

Un evento normalizado (`NormalizedInbound` sin la cuenta): número de WhatsApp del remitente, nombre de perfil si viene, texto, hilo, hora del servidor y hora del mensaje, e id del número de negocio. **Son datos personales de terceros:** ver los requisitos de ADR-0006 (región, retención, base legal, entorno aprobado) antes de usar datos reales.

## Secretos (solo por nombre, solo servidor)

`META_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` y `SUPABASE_SERVICE_ROLE_KEY`, leídos con el Secrets Manager. No están en la lista fija del núcleo (`ENV_SPEC`): añadirlos ahí es una decisión aparte porque una prueba fija esa lista. Sin ellos la ruta responde 503.

## Proveedores IA para NEX y KYNOVA

Reutilizar el AI Gateway existente, con una selección por tarea y presupuesto por empresa; no activar varias IAs en paralelo para cada mensaje.

| Uso                                                        | Propuesta                                                                                 | Condición                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Respuestas de NEX y guiones de Creator                     | Cloudflare Workers AI, empezando por el modelo ya configurado `@cf/zai-org/glm-4.7-flash` | Opción predeterminada: integra con el Worker existente, no requiere una clave de proveedor y su documentación promete no entrenar con el contenido y retención cero para inferencias estándar. Mantener apagados logs y caché de contenido; limitar cada llamada con el presupuesto del tenant. |
| Redacción que falle evaluación en el modelo predeterminado | Probar OpenAI API o Anthropic Haiku como alternativa pagada                               | No crear respaldo automático todavía. Primero comparar evals con datos ficticios, confirmar precio y privacidad vigentes, y usar el control de presupuesto.                                                                                                                                     |
| Gemini API                                                 | No usar su cuota gratuita con mensajes de clientes                                        | La página de precios indica que el contenido del nivel gratuito puede usarse para mejorar productos. Solo reconsiderar el servicio pagado tras revisión de privacidad y evals.                                                                                                                  |
| Investigación con tendencias, nichos y evidencia           | Google Trends/YouTube APIs y fuentes web, separados del redactor                          | El modelo por sí solo no es una fuente de tendencias. Cada recomendación debe guardar fuente, fecha y señales observadas.                                                                                                                                                                       |
| Voz, imágenes, miniaturas y video                          | Elegir proveedores por modalidad después                                                  | No comprar una suite multimodal ni llamar varios modelos hasta que cada tarea tenga evaluación, costo unitario y permiso del cliente.                                                                                                                                                           |

Cloudflare Workers AI ofrece 10.000 Neurons diarios sin costo; en Workers Paid, cobra US$0,011 por cada 1.000 Neurons sobre esa cuota. Para `glm-4.7-flash`, su tabla vigente lista US$0,060/M tokens de entrada y US$0,400/M de salida. El cupo puede agotarse y bloquear llamadas; no es una garantía de costo cero. AI Gateway solo enruta; si dirige el contenido a otro proveedor, rigen las condiciones de ese proveedor.

## Límites conocidos

- **Enrutamiento por empresa:** el webhook usa la llave aleatoria del callback para encontrar la cuenta; cada cuenta almacena su propio hash de verificación. No se ha probado el alta ni el enrutamiento con dos empresas reales en Meta.
- No hay límite de frecuencia todavía; antes están la firma y el tope de 256 KB.
- La bandeja `NEX → Bandeja de clientes` lee estas conversaciones y muestra el historial. El borrador exige permiso de escritura y que el mensaje más reciente sea del cliente; mantiene la aprobación humana obligatoria. La ruta usa el AI Gateway y el presupuesto persistente del tenant solo si coinciden una activación explícita por tenant, Workers AI, la llave de servidor y un prompt activo. Hoy el prompt `nex.nex.customer-reply` sigue en `draft`, por lo que la ruta devuelve el texto de resguardo sin consultar Cloudflare ni reservar presupuesto. No persiste borradores ni envía mensajes; la cola de salida sigue sin consumidor.
- El prompt y su evaluación están preparados, pero los evals de proveedor no se han ejecutado ni aprobado. `NEX_AI_CUSTOMER_REPLY_TENANT` no debe configurarse todavía. Aun después de activar IA, toda salida permanece como borrador sujeto a aprobación humana.
- Pendiente fuera del código: revisar el alta en Supabase de desarrollo, terminar app/número/webhook en Meta, configurar los secretos del Worker, realizar una prueba entrante controlada y completar revisión legal.

## Código

`lib/integrations/whatsapp/{webhook,handler,server,provision-server}.ts` · `lib/db/{inbound-events,whatsapp-accounts}.ts` · `app/api/v1/inbound/whatsapp/route.ts` · `app/api/v1/integrations/whatsapp/route.ts` · `app/api/v1/conversations/[id]/reply-draft/route.ts` · `app/(app)/platform/_components/WhatsappSetupForm.tsx` · `lib/ai/customer-reply.ts` · `prompts/nex/customer-reply.md` y `prompts/evals/nex/customer-reply.yaml` · migraciones `20261202003416`, `20261205182520` y `20261205200000` · `app/(app)/nex/inbox` · pruebas de webhook, alta, contrato, borrador, gates de IA y guardas de arquitectura.

### Alta por empresa (propuesta local)

El Centro de integraciones ofrece un alta de WhatsApp Cloud API para propietarios y administradores. El servidor verifica el token con Meta, lo cifra con AAD ligado a la empresa y cuenta, y crea la cuenta más la credencial cifrada en una sola transacción. La llave de entrada y el token de verificación son aleatorios; solo se guardan sus hashes y se devuelven una vez para configurar el callback. La verificación del webhook busca esos hashes por empresa, por lo que ya no requiere un `WHATSAPP_VERIFY_TOKEN` global. El secreto `META_APP_SECRET` continúa siendo del entorno/app y se usa para validar cada firma.

La operación de alta no envía mensajes. La compuerta `NEX_WHATSAPP_SENDER_ENABLED=false` se mantiene y los borradores conservan aprobación humana. Esta migración y la interfaz están solo en el clon local; no se han aplicado ni desplegado. La llave de entrada de la URL debe guardarse en el gestor seguro de Meta; si se pierde, hay que revocar y provisionar otra.

## Actualización 2026-12-05

El webhook firmado registra estados de entrega de mensajes del outbox; las bajas se guardan por empresa. Las pruebas de SQL reportadas pasan en PostgreSQL 16 temporal, no en Supabase. El envío sigue desactivado hasta la configuración y verificación de Preview y una prueba controlada con Meta.
