# Mii Creator en Miiverse

En el frontend local de desarrollo, **Mi Mii** (`/social/mii`) abre directamente el editor del repositorio de AnonymousUser98. Angular sirve el editor, sus modelos, texturas, audio y WASM en `/mii-creator/`, desde el mismo host y puerto que Miiverse. El backend usa su arranque habitual.

`Miiverse-demo-frontend-mii-creator` es el directorio de trabajo (`git worktree`) de la rama local `integracion/mii-creator`. Comparte el repositorio con `Miiverse-demo-frontend`, donde sigue abierta la rama `desarrollo`. Para probar esta integración, arranca el frontend desde el directorio de la rama de integración.

## Arranque

1. Si falta `vendor/`, extrae el contenido del [ZIP del commit d0fded9](https://github.com/AnonymousUser98/mii-creator/archive/d0fded9b77858c4ae1eca3aad4f808c365e33055.zip) en `tools/mii-creator/vendor/`. Deben existir `vendor/public/index.html`, `vendor/public/dist/main.js` y `vendor/public/FFLResHigh.dat`.
2. Ejecuta `npm start` desde el frontend. `prestart` prepara los archivos automáticamente. Entra a **Mi Mii** con tu sesión habitual.
3. Para compilar el frontend de desarrollo sin iniciarlo, ejecuta `npm run mii:prepare` y después `npm run build -- --configuration development`.

## Uso

- **Crear desde cero** abre las plantillas **Male** y **Female**. **Editar mi Mii** aparece cuando hay un Mii guardado y abre el último de la biblioteca local. **Save & Exit** guarda el resultado y lo activa para la próxima entrada a la plaza. Salir sin guardar conserva el personaje activo anterior.
- Para ver los Miis de otros jugadores, usa el frontend de desarrollo integrado y el backend actualizado de Miiverse. El backend comparte solo los rasgos del Mii en Socket.IO. Cada navegador construye el modelo, y PostgreSQL sigue guardando únicamente los datos habituales del jugador.

## Mantenimiento

- `prepare.cjs` conserva el paquete original y genera una copia local en `runtime/` con rutas relativas, una política que limita las conexiones a recursos del propio frontend y dos ajustes al bundle para inicializar el rostro y el audio. Las dos carpetas están ignoradas por Git. Angular copia `runtime/` únicamente en desarrollo.
- El editor guarda sus Miis en la biblioteca local del origen de Miiverse. La biblioteca de la versión anterior en el puerto `4201` pertenece a ese origen por separado.
- `creator-menu.js` adapta la biblioteca y publica la apariencia seleccionada. `creator-model.js` construye una copia animada para la plaza mediante un marco interno en el mismo frontend. El GLB se genera en cada navegador y permanece en memoria. La compilación de producción conserva el editor y el modelo de respaldo de Miiverse.
