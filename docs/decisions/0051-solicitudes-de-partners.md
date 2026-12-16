# ADR-0051 — Solicitudes de ingreso al programa de Partners

- **Estado:** Aprobado para implementación local por Jeffrey Hernandez, 2026-12-15
- **Contexto:** El portal `/partner-portal` muestra un error de perfil inexistente a quienes aún no son partners. El programa existente es por empresa, tiene aprobación humana y concede el dashboard solo al perfil activo.

## Decisión

1. Cada programa configurado genera un enlace de solicitud con su `tenantId`. El ID identifica el programa y no concede permisos. La base confirma que el programa existe antes de aceptar una solicitud.
2. La persona debe iniciar sesión y confirmar su correo. El servidor toma el email de Auth; nunca confía en uno enviado por el formulario.
3. El formulario recoge nombre, país ISO, teléfono internacional, confirmación de mayoría de edad y canales/experiencia de referidos. No recoge fecha de nacimiento ni wallet.
4. La aplicación se guarda como `pending` en una tabla aparte, aislada por `tenant_id`. RLS niega acceso directo a los solicitantes; RPCs verifican identidad y `private.can_write` para lectura/decisión del equipo.
5. Una solicitud no crea partner, código, link de referido, acceso al dashboard ni comisión. El equipo la revisa y usa el registro/aprobación existentes.
6. Una persona puede tener una solicitud por programa. Si la revisión ya inició, la solicitud no se puede volver a editar. El equipo puede rechazarla.
7. El wallet se agrega después de la aprobación cuando haya un canal de pagos definido.

## Consecuencias y límites

- Se añade PII de contacto y una marca de mayoría de edad. La tabla solo la leen miembros con permiso de escritura del programa; no se guarda DOB ni wallet.
- La aprobación de una solicitud y la activación del partner siguen siendo dos acciones administrativas existentes.
- El enlace puede compartirse públicamente; no es un secreto ni aprueba al solicitante.
- Reversión: ocultar el CTA y la lista de solicitudes; migración posterior elimina funciones, políticas y tabla solo tras definir retención y verificar que no hay solicitudes pendientes.

## Verificación requerida

- Comprobar applicant propio, email no confirmado, formulario inválido, duplicado, aislamiento entre tenants, lector de solo lectura y administrador; revertir fixtures SQL.
- Aplicar la migración al proyecto de desarrollo antes de habilitar el formulario en Preview. No aplicar a producción.
