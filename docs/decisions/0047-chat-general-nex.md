# ADR-0047: Chat general de NEX

- Estado: Aprobado para piloto limitado en Preview
- Fecha: 2026-12-07

## Decisión

Conectar el chat general autenticado de NEX a `POST /api/v1/nex/chat` y al ejecutor controlado existente. El endpoint valida usuario, empresa y rol; solo acepta historial de texto limitado. No da al modelo perfil de negocio, registros de clientes ni herramientas.

Para el piloto usa un único tenant seleccionado por `NEX_AI_CHAT_TENANT`, el binding de Cloudflare Workers AI detrás del AI Gateway y el modelo registrado `gw-fast-1`. Cada petición debe reservar presupuesto del tenant primero; solo hay un intento, sin fallback. El modo demo anónimo no llama al proveedor y sigue etiquetado como demostración.

El prompt está activo en versión 0.8.0 para el piloto de Nova Marketing Studio. Solo el entorno Preview recibe `NEX_AI_CHAT_TENANT`; producción no recibe el switch ni el binding. Supabase de desarrollo tiene asignado al tenant un límite de US$0,10 y 30 llamadas mensuales para `chat.reply`. La ruta permite una cota de entrada de hasta 16.000 tokens estimados, debajo del perfil registrado de 32.000 tokens de contexto; comprueba el tamaño antes de reservar presupuesto. Sin autenticación, membresía, binding, switch o reserva de presupuesto, la ruta falla cerrada y no genera texto de sustitución.

## Consecuencias y límites

- Un mensaje no autoriza operaciones; el chat no tiene herramientas. Cualquier automatización requiere una capacidad separada y permisos propios.
- El presupuesto se asignó en Supabase de desarrollo. Las cinco evaluaciones con proveedor real y la prueba manual de extremo a extremo siguen pendientes; no se debe invitar a clientes externos hasta completarlas.
- **Incidente corregido el 2026-12-14:** la ruta tenía un tope de 3.000 tokens, menor que el prompt activo más una pregunta normal (3.607–3.611 bytes estimados según idioma). La petición se rechazaba antes de reservar presupuesto o llamar al modelo. El tope quedó en 16.000 y las pruebas de regresión cubren una consulta inicial en los ocho idiomas y el rechazo sin consumo de presupuesto cuando se excede el tope.
- La respuesta no usa streaming todavía; el piloto entrega la respuesta completa después de que termine la llamada.
- No se activa producción ni se habilita ningún tenant distinto de Nova en Preview.
