# Entre dos

PWA para parejas a distancia (iPhone y Android): toque, pregunta del día, cuenta regresiva para el reencuentro y cartas con fecha de apertura.

- **Sincronización en vivo:** Server-Sent Events (`/api/stream`); los dos teléfonos se actualizan solos.
- **Avisos:** Web Push (en iPhone requiere iOS 16.4+ y la app agregada a inicio). Las claves VAPID se generan solas y se guardan en la base.
- **Actualización automática:** cada deploy cambia la versión del service worker; la app instalada se actualiza sola cuando no estás escribiendo.
- **Offline:** la interfaz y el último estado quedan en caché.

## Local

```
npm install
npm start   # http://localhost:3300
```

Sin `DATABASE_URL` guarda en `data.json` (solo para desarrollo).

## Render

1. Crea una base Postgres gratis y permanente en https://neon.tech y copia su connection string.
2. En Render: New → Blueprint → este repo (usa `render.yaml`).
3. Pon `DATABASE_URL` con la URL de Neon.

Cada `git push` a `main` vuelve a desplegar la app y los teléfonos se actualizan solos.
