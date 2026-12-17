# ADR-0050 — Portal seguro de autoservicio para Partners

- **Estado:** Desplegado en Preview; recorrido real de un partner pendiente
- **Fecha:** 2026-12-15
- **Decisor:** Jeffrey Hernandez
- **Contexto:** El panel `/platform/partners` es administrativo y entrega el snapshot completo del programa a miembros de la empresa. No sirve como portal para un partner externo. La función actual conserva los datos de partners, clientes, comisiones y pagos en un estado JSON versionado.

## Decisión

1. Crear `/partner-portal` como superficie independiente del layout de empresas. El login debe ser válido y el partner debe tener un perfil activo de tipo `referral`.
2. La base identifica al usuario con `auth.uid()` y exige un correo de Auth confirmado. Busca coincidencia exacta tras normalizar el correo, y niega acceso si encuentra cero o más de un perfil activo.
3. Un RPC `SECURITY DEFINER` devuelve solo las métricas del partner autenticado. No devuelve correo del partner o de clientes, `actorId`, ID de empresa, ID de factura, referencias externas de pagos, auditoría ni información de otro partner.
4. El RPC es ejecutable únicamente por `authenticated`; no recibe un correo, tenant o partner ID del cliente. El dashboard es de solo lectura.
5. `/r/{code}` guarda el código en una cookie `HttpOnly`, `SameSite=Lax` y de 30 días, y lleva al sitio. Solo el endpoint autenticado de creación de empresa consume esa cookie; una función SQL valida de nuevo código, partner activo, correo confirmado y unicidad, y registra el alta en el snapshot del programa dentro de la misma transacción.
6. Solicitar, aprobar o registrar pagos permanece sujeto a los controles existentes y a personas distintas. Este portal no inicia transferencias ni habilita ningún proveedor.

## Consecuencias y límites

- El correo guardado en el perfil debe coincidir con el correo verificado en la cuenta de Auth. Un perfil no activo, ambiguo o sin correo confirmado no obtiene acceso.
- Las dos migraciones se aplicaron al proyecto Supabase de desarrollo `kynova-spike-desechable`; no se aplicaron a producción.
- La ruta pública solo establece una cookie y redirige; no consulta ni modifica la base, no cuenta clics y no recibe PII. La atribución final requiere una sesión autenticada y verificada. Un código no válido nunca bloquea crear la empresa y se informa si una invitación no quedó atribuida.
- El portal no conecta Billing con las comisiones, no procesa pagos y no permite al partner solicitar un retiro todavía.
- Reversión: retirar `/partner-portal` y su API, y después quitar el grant/revertir la función en una migración posterior. No se destruyen snapshots ni registros.

## Revisión de seguridad

- Consulta autenticada, sin parámetros de identidad del cliente.
- Correo confirmado consultado desde `auth.users`, no confiado desde el cuerpo HTTP.
- Coincidencias múltiples fallan cerradas.
- RPC sin acceso anónimo y salida por lista permitida con mínimos datos.
- La atribución solo ocurre dentro del alta autenticada; el código se valida de nuevo y nunca se acepta un partner o tenant indicado por el cliente.
- Respuesta API `no-store`; estados de error genéricos.
- Verificado en el proyecto de desarrollo: ambas migraciones registradas; los RPC son `SECURITY DEFINER`, tienen `search_path` vacío, no son ejecutables por `anon` ni `service_role`, y sí por `authenticated`.
- 54 pruebas enfocadas pasan localmente, incluidas 8 nuevas para el portal, enlace, atribución y compatibilidad de creación de empresa; también pasan typecheck, ESLint y formato. CI pasó build del Worker, typecheck, lint y suite completa; desplegó el commit `80e703a` a Preview.
- Smoke HTTP de Preview: `/partner-portal` redirige a login sin sesión, el API devuelve 401 sin sesión, y `/r/KYN-AB12` redirige con cookie `HttpOnly`, `Secure`, `SameSite=Lax` y duración de 30 días. No se usó un código real ni se creó empresa.
- Una prueba transaccional contra Supabase de desarrollo verificó partner confirmado, privacidad de correos, atribución de alta, auto-referencia marcada para revisión y aislamiento de otro usuario; la transacción revirtió todos los fixtures. La regresión permanente `supabase/tests/partner_portal.sql` se incorpora al flujo de aislamiento de CI y también revierte sus datos.
- Las migraciones se aplicaron al Supabase de desarrollo y se verificaron permisos/RPC; no se hizo el recorrido de una cuenta real de partner, por lo que falta comprobar la lectura de su dashboard y atribución del alta con sesión real. Billing → comisiones y retiros siguen pendientes.
