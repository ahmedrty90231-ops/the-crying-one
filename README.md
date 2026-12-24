# THE CRYING ONE

Кооперативный 3D-хоррор от первого лица (React, TypeScript, Vite, Three.js, Tailwind, PeerJS).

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
WebRTC через PeerJS (публичный сервер сигнализации) и STUN Google. TURN нет, поэтому в некоторых
мобильных и корпоративных сетях соединение может не установиться.
