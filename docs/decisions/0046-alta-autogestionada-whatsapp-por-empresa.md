# ADR-0046: Alta autogestionada de WhatsApp por empresa

- Estado: Propuesto para desarrollo local
- Fecha: 2026-12-05
- Amplía ADR-0045; conserva su aprobación humana y compuerta de envío

## Decisión

El Centro de integraciones permite al propietario o administrador conectar un número de WhatsApp Cloud API por empresa. El servidor valida el bearer token con Graph API antes de guardarlo, lo cifra con AES-GCM y AAD `${tenantId}:whatsapp:${integrationAccountId}`, y provisiona la cuenta y credencial cifrada de forma atómica mediante una RPC de servicio. No se devuelve ni registra el bearer token.

Se generan una llave aleatoria de enrutamiento y un token aleatorio de verificación por cuenta. Solo se persiste SHA-256 de ambos. El endpoint GET de Meta busca los hashes y responde al challenge únicamente cuando coinciden con una cuenta WhatsApp activa. El token se muestra una sola vez al usuario que conectó la cuenta; `META_APP_SECRET` sigue siendo compartido por app y entorno.

## Consecuencias y límites

- El usuario configura en Meta la URL de callback entregada y suscribe el campo `messages`.
- La llave de enrutamiento aparece en la URL y debe tratarse como secreto; se almacena en Meta, nunca en logs.
- Configurar la credencial no activa el envío. La compuerta de Preview sigue en `false`; las respuestas requieren aprobación humana.
- Se requieren `KYNOVA_ENCRYPTION_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `META_APP_SECRET` y una URL pública HTTPS.
- El alta solo llama a Graph API después de que una persona envíe el formulario. Las pruebas locales usan respuestas falsas y no llaman a Meta.
- La migración no se ha aplicado en Supabase y la ruta no se ha desplegado. PostgreSQL temporal no sustituye una verificación en Supabase.
