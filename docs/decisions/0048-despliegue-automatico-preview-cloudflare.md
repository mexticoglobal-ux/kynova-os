# ADR-0048: Despliegue automático y verificado de Preview en Cloudflare

- Estado: Aceptado para la rama de Preview
- Fecha: 2026-12-06
- Aprobación: solicitud explícita de Jeffrey de ver KYNOVA publicado en Cloudflare con cada cambio

## Decisión

Los pushes a `feat/creator-studio-guided` ejecutan el workflow `Worker build`. El workflow instala desde el lockfile y exige build de OpenNext, dry run de Wrangler, typecheck, lint, pruebas y escaneo de la canaria. Solo después de que todo pase usa `CLOUDFLARE_API_TOKEN` para desplegar al entorno `preview` (`kynova-os-preview`) y comprueba que la URL pública responde.

El workflow manual solo despliega cuando el usuario escribe `PREVIEW`. Cambiar únicamente el propio workflow no inicia un despliegue. Producción permanece fuera de este flujo.

## Consecuencias y límites

- Los cambios deben llegar a GitHub en la rama configurada para aparecer en la URL; un cambio local no se publica.
- El secreto `CLOUDFLARE_API_TOKEN` debe existir como secret del repositorio. El workflow falla antes de desplegar si falta.
- Un fallo de prueba o build bloquea el despliegue automáticamente.
- La URL compartida es `https://kynova-os-preview.novamarketingstudiocr.workers.dev`; aún no requiere dominio propio.
- El Preview no convierte una función en real si sus integraciones o datos siguen apagados; cada módulo conserva sus propios controles.
- No se ha ejecutado este nuevo flujo en GitHub. La versión actual del árbol de trabajo tampoco se ha publicado.
