# Chat general de NEX

> Estado: piloto autenticado de chat activo solo en Preview para Nova Marketing Studio (`00000000-0000-0000-0000-00000000000a`). La demo anónima sigue usando respuestas locales. Presupuesto asignado en Supabase de desarrollo: US$0,10 por ciclo mensual y 30 llamadas; no incluye datos del negocio ni acciones.

## Camino implementado

- La pantalla autenticada envía hasta 12 turnos de texto a `POST /api/v1/nex/chat`; el servidor valida contrato, sesión, empresa y rol de escritura.
- Solo la empresa cuyo UUID coincide con `NEX_AI_CHAT_TENANT` podría llamar al modelo. La ruta exige el binding Workers AI, reserva el presupuesto persistente del tenant y permite una llamada a `gw-fast-1` por AI Gateway, sin fallback.
- Una denegación de presupuesto o cualquier fallo devuelve un error; no se inventa una respuesta local en el modo autenticado. En modo demo el chat permanece local y se etiqueta como demostración.
- El chat no recibe perfil empresarial, datos de clientes ni herramientas: solo el historial de conversación. No puede ejecutar operaciones.

## Límites y verificación del piloto

El prompt fue revisado para inyección, invención de hechos, divulgación de datos, solicitudes de credenciales y afirmaciones de operaciones. La suite declarativa existe en `prompts/evals/nex/chat.yaml`; sus evaluaciones con respuestas reales del proveedor todavía no se han ejecutado. La prueba manual de extremo a extremo con una sesión de Nova también sigue pendiente.

El Worker Preview recibe `NEX_AI_CHAT_TENANT` únicamente bajo `env.preview`; producción no tiene este interruptor ni el binding Workers AI. El presupuesto persistente permite hasta US$0,10 o 30 llamadas del tenant Nova, lo que ocurra primero. Cada llamada exige autenticación, membresía con permiso de escritura, binding, prompt activo y reserva previa. Al alcanzar el límite, la API falla cerrada.

No se afirma que el comportamiento del modelo haya pasado las cinco evaluaciones ni que la interfaz autenticada se haya probado manualmente. El despliegue de Preview y la ruta se deben confirmar con CI y una sesión real de Nova antes de invitar testers externos.
