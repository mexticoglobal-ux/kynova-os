# Chat general de NEX

> Estado: la ruta está conectada al ejecutor controlado de Workers AI para un piloto autenticado de una empresa. **Sigue apagada**: el prompt `nex.nex.chat` está en borrador y `NEX_AI_CHAT_TENANT` no está configurada. La demo anónima sigue usando respuestas locales.

## Camino implementado

- La pantalla autenticada envía hasta 12 turnos de texto a `POST /api/v1/nex/chat`; el servidor valida contrato, sesión, empresa y rol de escritura.
- Solo la empresa cuyo UUID coincide con `NEX_AI_CHAT_TENANT` podría llamar al modelo. La ruta exige el binding Workers AI, reserva el presupuesto persistente del tenant y permite una llamada a `gw-fast-1` por AI Gateway, sin fallback.
- Una denegación de presupuesto o cualquier fallo devuelve un error; no se inventa una respuesta local en el modo autenticado. En modo demo el chat permanece local y se etiqueta como demostración.
- El chat no recibe perfil empresarial, datos de clientes ni herramientas: solo el historial de conversación. No puede ejecutar operaciones.

## Para encender el piloto

1. Ejecutar y aprobar las evaluaciones del prompt con el modelo elegido; solo entonces cambiar su estado a `active`.
2. Verificar en Supabase de desarrollo la configuración de presupuesto de `chat.reply`, su límite de gasto y límite de llamadas, y la credencial de servidor del Worker.
3. En `kynova-os-preview`, configurar `NEX_AI_CHAT_TENANT` con el UUID de una empresa de prueba autorizada.
4. Desplegar a Preview y probar con esa empresa; comprobar gasto conciliado, aislamiento y fallos. No activar producción con este interruptor.

La suite de evaluaciones y la ruta todavía no se han ejecutado con un proveedor real ni contra Supabase remoto. El endpoint responde 503 hasta cumplir los controles del prompt y el tenant.
