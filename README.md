# LOST KINGDOMS — fangame 2D top-down (v0.1)
**Un jugador / IA:** abre `index.html` en Chrome/Edge/Firefox (no necesita servidor).
**Multijugador online:** ejecuta `node server/server.js` y abre `http://IP:8080` en cada dispositivo (guía completa, publicación en Internet y protocolo en `docs/MULTIPLAYER.md`; pruebas con `npm test`).

## Contenido jugable
- Menú, Aldea Oso (mapa completo), protagonista Bram, 8 direcciones, colisiones, cámara suave.
- **Modo aventura**: capítulo 1 con NPCs, misiones, diarios, cofres, tarros de miel y cinemática.
- **Modo asimétrico**: 1 cazador vs 6 supervivientes (bots), 4 generadores con minijuegos, habilidades, persecución, puerta de escape, resultados. Puedes jugar de cualquiera de los dos bandos.
- Tienda, personajes, colección, opciones, guardado local, controles táctiles (joystick virtual) para Android.
- **Multijugador online**: salas privadas con código de 4 dígitos, lobby con LISTO, anfitrión (mapa, cazador, expulsar), reconexión; hasta 7 jugadores (1 cazador + 6 supervivientes, bots en los huecos), servidor autoritativo a 30 Hz con predicción y reconciliación en el cliente.
- Otros 4 mapas aparecen como "Próximamente".

## Controles
WASD/flechas mover · Shift correr · E interactuar · Espacio / Q habilidades · F acción · Esc pausa.

## Estructura
`js/` módulos (`LK.*`), `server/` (servidor Node), `css/`, `assets/`, `tools/` (previews, simulador de balance, generador de audio).

Nota: los personajes y la historia son originales; no se usan personajes ni nombres de otros juegos.


## v0.4 — Despliegue en Render (Express + Socket.IO)
- Entrada: `server.js` (Express sirve `public/`, Socket.IO para el tiempo real, `process.env.PORT`, `/health`).
- Si Express/Socket.IO no están instalados, arranca un modo de respaldo con WebSocket propio (así se probó el protocolo: `npm test`, 43 comprobaciones).
- `npm run build` crea `dist/render` (cliente unido en `public/game.js`, simulación en `server/sim.js`) listo para subir.
- Guía para Android: `docs/TUTORIAL_ANDROID_RENDER.md`.
- Pruebas del camino Socket.IO: `node tests/test_socketio_mock.js` usa Express/Socket.IO **simulados** (no hay red para instalar los reales).
