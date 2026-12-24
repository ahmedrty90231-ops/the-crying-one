# THE CRYING ONE

Кооперативный 3D-хоррор от первого лица (React, TypeScript, Vite, Three.js, Tailwind, Trystero).

## Запуск
    npm install
    npm run dev
    npm run build

## Деплой на Vercel
Import Project → Framework Preset: **Vite** → Deploy. Переменные окружения не нужны.

## Ассеты
`public/models/`: monster, male, female, flashlight, energy (`.glb`).
`public/sounds/`: ambient, crying, screamer, footsteps, door, heartbeat, drink (`.mp3`).
Отсутствующий файл заменяется процедурной моделью или синтезированным звуком.

## Сеть
WebRTC через `trystero`: сигнализация идёт одновременно по публичным реле Nostr и MQTT-брокерам (своего сервера нет),
STUN Google, публичный TURN PeerJS как запасной путь. Для очень строгих сетей надёжнее свой TURN (`rtcConfig` в `src/game/net.ts`).
Комната: 6-значный код, до 6 игроков, хост управляет монстром, дверями и предметами (20 обновлений в секунду).

* `Enter` / значок чата — текстовый чат.
* `M` / значок микрофона — голосовой чат (нужен HTTPS или localhost).
* Удар по игроку, пока есть другие на ногах, ранит без скримера (45 секунд на помощь).
* Удерживайте `E` 3 секунды в радиусе 2.5 м, чтобы поднять напарника (3 секунды неуязвимости и ускорение).
* Погибший наблюдает через камеру живого напарника (клик, `A` / `D`).
