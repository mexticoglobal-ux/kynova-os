# ADR-0049 — Acceso principal por enlace mágico en Preview

- **Estado:** Aceptado
- **Fecha:** 2026-12-07
- **Contexto:** El login de la aplicación promete un código, pero la plantilla predeterminada del proyecto Supabase envía un enlace mágico. La ruta principal `/api/auth/request` no fijaba `emailRedirectTo`, así que Supabase usaba la URL del proyecto (configurada para desarrollo local). Al abrir el enlace desde Preview el navegador intentaba volver a `localhost`; además, el formulario no admitía ese enlace.

## Decisión

La solicitud del login principal fija el callback a la ruta de Auth ya utilizada por el spike, derivada de la lista cerrada de orígenes de `SPIKE_ALLOWED_ORIGINS`. Se conserva la verificación por OTP cuando el correo sí incluye el código. Para el enlace, el navegador debe conservar el verificador PKCE en el mismo perfil.

El destino posterior al login se guarda en una cookie `HttpOnly`, `SameSite=Lax`, `Path=/` con duración de diez minutos. El callback acepta únicamente rutas de aplicación permitidas por `safeNext`; si falta o es inválido, envía al dashboard. Los enlaces del spike que no establecen esa cookie siguen retornando a `/spike`.

No se modifica la configuración remota de Supabase ni se añade ningún origen. Se reutiliza el callback existente, que debe permanecer en la lista de Redirect URLs del proyecto de desarrollo.

## Consecuencias

- La plantilla estándar de enlace mágico puede iniciar sesión en la aplicación Preview y devolver a `/nex`.
- El código OTP sigue disponible como alternativa si la plantilla incluye `{{ .Token }}`.
- Un enlace abierto en otro perfil del navegador no tendrá el verificador PKCE y debe volver al login con un mensaje claro.
- El callback sigue sin habilitar producción.

## Verificación

Pruebas automáticas para el retorno fijo del login principal, preservación del destino, rechazo de origen no permitido, destino inseguro, intercambio PKCE y limpieza de cookie; pruebas existentes del spike.

La prueba manual con correo real y Preview se mantiene pendiente hasta desplegar este cambio. No se cambia la lista de Redirect URLs remota.
